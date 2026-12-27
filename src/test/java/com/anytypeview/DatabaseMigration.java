package com.anytypeview;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.Objects;
import java.util.Properties;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Ferramenta de operação manual, fora do artefato distribuído aos clientes. */
public final class DatabaseMigration {
    private static final List<String> TABLES = List.of(
        "sync_run", "daily_snapshot", "snapshot_object", "activity_day", "observed_anytype_schema", "study_pause_note"
    );

    public static void main(String[] args) throws Exception {
        if (args.length != 4 || !List.of("import", "verify", "migrate").contains(args[0])
            || !args[1].startsWith("jdbc:postgresql://") || args[1].contains("?")) {
            throw new IllegalArgumentException("import|verify|migrate JDBC_URL DIRETORIO_CERTIFICADO COPIA_SQLITE");
        }
        var target = dataSource(args[1], Path.of(args[2]));
        if (!args[0].equals("verify")) {
            Flyway.configure().dataSource(target).load().migrate();
        }
        if (args[0].equals("migrate")) {
            return;
        }

        Path file = Path.of(args[3]).toRealPath();
        try (var source = DriverManager.getConnection("jdbc:sqlite:" + file.toUri() + "?mode=ro");
             var destination = target.getConnection()) {
            source.setAutoCommit(false);
            checkSource(source);
            destination.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            destination.setReadOnly(args[0].equals("verify"));
            destination.setAutoCommit(false);
            try {
                if (args[0].equals("import")) {
                    try (var statement = destination.createStatement()) {
                        statement.execute("set local lock_timeout = '5s'");
                        statement.execute("lock table " + String.join(", ", TABLES) + " in exclusive mode");
                        for (String table : TABLES) {
                            try (var rows = statement.executeQuery("select 1 from " + table + " limit 1")) {
                                if (rows.next()) {
                                    throw new SQLException("Destino já contém dados em " + table);
                                }
                            }
                        }
                    }
                    for (String table : TABLES) {
                        copyTable(source, destination, table);
                    }
                }
                for (String table : TABLES) {
                    compareTable(source, destination, table);
                }
                destination.commit();
            } catch (Exception error) {
                destination.rollback();
                throw error;
            }
        }
    }

    static DriverManagerDataSource dataSource(String url, Path directory) throws Exception {
        var settings = new Properties();
        try (var input = Files.newInputStream(directory.resolve("database.properties"))) {
            settings.load(input);
        }
        var properties = new Properties();
        properties.setProperty("user", settings.getProperty("spring.datasource.username"));
        properties.setProperty("sslmode", "verify-full");
        properties.setProperty("sslrootcert", directory.resolve("root.crt").toString());
        properties.setProperty("sslkey", directory.resolve("client.p12").toString());
        properties.setProperty("sslpassword", settings.getProperty("spring.datasource.hikari.data-source-properties.sslpassword"));
        properties.setProperty("reWriteBatchedInserts", "true");
        properties.setProperty("connectTimeout", "5");
        properties.setProperty("socketTimeout", "60");
        return new DriverManagerDataSource(url, properties);
    }

    private static void checkSource(Connection source) throws SQLException {
        try (var statement = source.createStatement()) {
            try (var result = statement.executeQuery("pragma integrity_check")) {
                if (!result.next() || !"ok".equals(result.getString(1))) {
                    throw new SQLException("Falha de integridade no SQLite");
                }
            }
            for (String sql : List.of("pragma foreign_key_check",
                "select 1 from daily_snapshot d where object_count <> "
                    + "(select count(*) from snapshot_object s where s.daily_snapshot_id = d.id)")) {
                try (var result = statement.executeQuery(sql)) {
                    if (result.next()) {
                        throw new SQLException("Referências ou totais inválidos na origem");
                    }
                }
            }
        }
    }

    private static void copyTable(Connection source, Connection destination, String table) throws SQLException {
        try (var statement = source.createStatement();
             var rows = statement.executeQuery("select * from " + table)) {
            var metadata = rows.getMetaData();
            int count = metadata.getColumnCount();
            var columns = new java.util.StringJoiner(", ");
            for (int i = 1; i <= count; i++) {
                String name = metadata.getColumnName(i);
                if (!name.matches("[a-z_]+")) {
                    throw new SQLException("Nome de coluna inválido");
                }
                columns.add(name);
            }
            String sql = "insert into " + table + " (" + columns + ") values (" + "?, ".repeat(count - 1) + "?)";
            try (var insert = destination.prepareStatement(sql)) {
                int pending = 0;
                while (rows.next()) {
                    for (int i = 1; i <= count; i++) {
                        insert.setObject(i, rows.getObject(i));
                    }
                    insert.addBatch();
                    if (++pending == 500) {
                        insert.executeBatch();
                        pending = 0;
                    }
                }
                if (pending > 0) {
                    insert.executeBatch();
                }
            }
        }
    }

    private static void compareTable(Connection source, Connection destination, String table) throws SQLException {
        String sql = "select * from " + table + " order by id";
        try (var left = source.createStatement(); var right = destination.createStatement()) {
            right.setFetchSize(500);
            try (var a = left.executeQuery(sql); var b = right.executeQuery(sql)) {
                int count = 0;
                var metadata = a.getMetaData();
                if (metadata.getColumnCount() != b.getMetaData().getColumnCount()) {
                    throw new SQLException("Estrutura divergente em " + table);
                }
                while (a.next()) {
                    if (!b.next()) {
                        throw new SQLException("Faltam linhas em " + table);
                    }
                    count++;
                    for (int i = 1; i <= metadata.getColumnCount(); i++) {
                        String name = metadata.getColumnName(i);
                        if (!Objects.equals(a.getObject(i), b.getObject(name))) {
                            throw new SQLException("Divergência em " + table + "." + name + ", linha " + count);
                        }
                    }
                }
                if (b.next()) {
                    throw new SQLException("Linhas extras em " + table);
                }
                System.out.println(table + " OK: " + count);
            }
        }
    }
}
