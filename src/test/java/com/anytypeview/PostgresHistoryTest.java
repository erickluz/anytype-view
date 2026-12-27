package com.anytypeview;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.anytypeview.core.dto.AnytypeObjectSnapshotDTO;
import com.anytypeview.core.dto.AnytypeSnapshotDataDTO;
import com.anytypeview.core.dto.CreateStudyPauseNoteDTO;
import com.anytypeview.core.gateway.DashboardGateway;
import com.anytypeview.core.gateway.SnapshotGateway;
import com.anytypeview.core.gateway.StudyPauseNoteGateway;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@EnabledIfEnvironmentVariable(named = "AV_TRIAL_CERT_DIR", matches = ".+")
@DisplayName("Histórico compartilhado no banco PostgreSQL de ensaio")
class PostgresHistoryTest {
    @TestConfiguration
    static class TrialDatabase {
        @Bean
        DataSource dataSource() throws Exception {
            return DatabaseMigration.dataSource("jdbc:postgresql://192.168.0.85:55432/av_trial",
                Path.of(System.getenv("AV_TRIAL_CERT_DIR")));
        }
    }

    @Autowired private SnapshotGateway snapshots;
    @Autowired private StudyPauseNoteGateway notes;
    @Autowired private DashboardGateway dashboard;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private final AnytypeObjectSnapshotDTO object = new AnytypeObjectSnapshotDTO(
        "item", "type", "concept", "Conceito", "Ação", false, null,
        "2026-01-02T01:00:00Z", "hash", "[]"
    );

    private AnytypeSnapshotDataDTO data(AnytypeObjectSnapshotDTO... objects) {
        return new AnytypeSnapshotDataDTO("space", "Teste", List.of(objects));
    }

    @Test
    @Transactional
    @DisplayName("Substitui o mesmo dia e preserva uma única atividade no fuso do painel")
    void shouldReplaceSnapshotAndActivity() {
        snapshots.saveDailySnapshot(data(object));
        var second = snapshots.saveDailySnapshot(data(object));
        assertThat(jdbc.queryForList("select id from daily_snapshot where snapshot_date = ?", String.class,
            second.snapshotDate().toString())).containsExactly(second.snapshotId());
        assertThat(jdbc.queryForList("select object_count from activity_day where activity_date = '2026-01-01' "
            + "and source = 'LAST_MODIFIED_DATE'", Integer.class)).containsExactly(1);
        assertThat(dashboard.latestConcepts().orElseThrow().items()).hasSize(1);
    }

    @Test
    @DisplayName("Reverte todas as alterações da sincronização se houver objeto duplicado")
    void shouldRollbackOnDuplicateObject() {
        var before = jdbc.queryForList("select id from daily_snapshot order by id", String.class);
        assertThatThrownBy(() -> snapshots.saveDailySnapshot(data(object, object)))
            .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.queryForList("select id from daily_snapshot order by id", String.class)).isEqualTo(before);
    }

    @Test
    @DisplayName("Recusa gravação simultânea por outra conexão")
    void shouldRejectConcurrentWrite() throws Exception {
        try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("select pg_advisory_xact_lock(91324501)");
            assertThatThrownBy(() -> snapshots.saveDailySnapshot(data(object)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("Outra sincronização");
            connection.rollback();
        }
    }

    @Test
    @Transactional
    @DisplayName("Permite criar, editar e remover anotações de pausa")
    void shouldManageNotes() {
        var today = LocalDate.now();
        var note = notes.create(new CreateStudyPauseNoteDTO(today, today, "Pausa", "#7c3aed"));
        var edited = notes.update(note.id(), new CreateStudyPauseNoteDTO(today, today, "Férias", "#2563eb"));
        assertThat(notes.list()).contains(edited);
        notes.delete(note.id());
        assertThat(notes.list()).doesNotContain(edited);
    }
}
