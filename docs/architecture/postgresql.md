# PostgreSQL do Anytype View

O Windows e o Mac acessam `jdbc:postgresql://192.168.0.85:55432/anytype_view`. A porta 5432 do host já estava ocupada. Somente o PostgreSQL fica no servidor. Cada dispositivo mantém seu Anytype em `127.0.0.1:31009` e o View em [127.0.0.1:8080](http://127.0.0.1:8080/).

## Instalar no Mac

O pacote de 27/12/2026 está em `~/anytype-view/macos` no servidor. Ele contém o JAR já compilado, o certificado do Mac e o ID do espaço do Windows. É necessário Java 21 ou superior. Na primeira instalação, use o Terminal do Mac. O teste do diretório evita sobrescrever uma configuração existente.

```sh
umask 077
mkdir -p "$HOME/.anytype-view"
test ! -e "$HOME/.anytype-view/db" && test ! -e "$HOME/.anytype-view/anytype-view.jar" &&
  scp -r 'erick@192.168.0.85:anytype-view/macos/*' "$HOME/.anytype-view/"
java -jar "$HOME/.anytype-view/anytype-view.jar"
```

Abra [o painel local](http://127.0.0.1:8080/). É possível consultar o histórico sem chave do Anytype. Para sincronizar, aguarde a atualização do espaço Evolução Técnica no Anytype do Mac. Configure `ANYTYPE_API_KEY` nesse computador com uma chave da instalação local antes de iniciar o View. No zsh, para informar a chave sem gravá-la no histórico de comandos, encerre o processo anterior com Ctrl+C e execute

```sh
read -rs 'ANYTYPE_API_KEY?Chave local do Anytype > '
export ANYTYPE_API_KEY
java -jar "$HOME/.anytype-view/anytype-view.jar"
```

Confira o painel e as pausas em ambas as máquinas. Após sincronizar no Mac, atualize a página no Windows. Se o ID do espaço divergir, a sincronização será recusada. O bloqueio transacional protege a gravação simultânea. Uma execução posterior ainda substitui o snapshot do dia, por isso só sincronize a partir de uma instalação atualizada.

## Executar a partir do projeto

No Windows use `run.bat`. No macOS com o código-fonte use `sh run.sh`. Os dois scripts requerem Maven e Java 21 ou superior. O caminho de configuração é `~/.anytype-view/db/`, já preparado no Windows. A opção `APP_DATABASE_URL` permite selecionar outro PostgreSQL para ensaio. Remova eventuais URLs antigas de SQLite.

Cada pasta de configuração contém `database.properties` (usuário, senha do arquivo PKCS#12 e ID do espaço), `client.p12` (credencial privada) e `root.crt` (CA). Restrinja a pasta ao usuário local. Mantenha os arquivos fora do Git. A chave do Anytype permanece separada.

## Registro da migração em 27/12/2026

| Verificação | Resultado |
| --- | --- |
| Origem única | SQLite do Windows com 19 snapshots de 18/08/2026 a 09/10/2026 |
| Flyway | V001 a V005 executadas no PostgreSQL vazio |
| Importação e restauração | Todas as colunas das seis tabelas iguais às da cópia do Windows |
| Antes da primeira sincronização | 72 execuções, 10.474 objetos históricos, 49 dias de atividade, 7 pausas e 0 esquemas observados |
| Após sincronização pelo Windows | 73 execuções, 20 snapshots, 11.168 objetos históricos, 56 dias de atividade e 7 pausas |
| Painel após a troca | 100 temas, 573 conceitos, 16 checkpoints e 5 aplicações |
| Ensaios | Recriação do contêiner, gravações simultâneas, CRUD de pausas, reversão por falha e erro HTTP 503 com banco indisponível |
| Clientes | Duas instâncias no Windows com resultados iguais. Mac pendente de teste manual |

O histórico original, a cópia de segurança, a versão anterior do JAR e dois dumps da migração foram preservados no Windows. O arquivo original fica em `%USERPROFILE%\.anytype-view\anytype-view.sqlite` e as cópias em `%USERPROFILE%\.anytype-view\migration-20261227`. Os bancos temporários de ensaio e restauração foram removidos após a validação.

## Operação no servidor

Entre com `ssh erick@192.168.0.85` e use `cd ~/anytype-view`. Os arquivos de infraestrutura estão em [deploy/postgres](../../deploy/postgres). O serviço `db` usa `postgres:16`, volume `anytype_view_pgdata` e reinício automático. Para consultar o estado use `docker compose ps`. Para recriar o serviço com a mesma persistência use `docker compose up -d --wait`. Evite `down -v`, que remove o volume.

O PostgreSQL aceita [certificados de cliente](https://www.postgresql.org/docs/16/auth-cert.html) da CA privada para os papéis `av_windows` e `av_macos` na rede `192.168.0.0/24`. A porta está publicada na interface LAN. O controle de acesso identifica cada computador pelo certificado, sem fixar o IP do Mac. Os clientes verificam o IP do servidor com [sslmode=verify-full](https://jdbc.postgresql.org/documentation/ssl/). O certificado do servidor e os de cliente vencem em **31/03/2029**. Renove-os com a mesma CA antes dessa data e redistribua os arquivos de cada dispositivo. Em caso de perda de uma credencial, desabilite o papel afetado e revogue o certificado antes de reativá-lo.

`setup-tls.sh` e `bootstrap.sql` são exclusivos da criação inicial em ambiente vazio. O primeiro gera a CA e as credenciais. A criação inicial ainda exige acrescentar o mesmo `anytype.space-id` às configurações dos dois clientes. O segundo prepara os papéis e os bancos. Aplique `grants.sql` como administrador após o Flyway.

### Backup e recuperação

O cron de erick executa `backup.sh` diariamente às 03h15 no horário do servidor. Os dumps ficam em `~/anytype-view/backups/` fora do volume, com retenção de 14 dias. O log é `~/anytype-view/backups.log`. O diretório `private/` guarda a cópia SQLite original da transferência, o dump anterior à primeira sincronização e os segredos da instalação. Proteja esse diretório separadamente. A rotina diária usa o mesmo disco do servidor. As cópias externas feitas no Windows são da migração, sem replicação automática.

Para validar periodicamente, escolha um dump, restaure em uma base vazia separada e confira as contagens. Exemplo para um novo banco temporário, a partir de `~/anytype-view`

```sh
set -e
dump=$(ls -t backups/anytype_view-*.dump | head -1)
test -s "$dump"
docker compose exec -T -u postgres db createdb av_check
docker compose exec -T -u postgres db pg_restore --single-transaction --exit-on-error -d av_check < "$dump"
docker compose exec -T -u postgres db psql -d av_check -c 'select count(*), max(snapshot_date), sum(object_count) from daily_snapshot'
docker compose exec -T -u postgres db psql -d av_check -c 'select count(*) from snapshot_object'
```

Quando terminar a verificação, remova apenas a base temporária criada para ela. Para recuperar o serviço, pare os clientes, preserve o banco atual e valide a restauração antes de trocar a base. Já houve gravações após a migração. Retornar ao SQLite original exige reconciliar essas alterações.

### Manutenção de esquema e testes

O cliente não executa DDL. O utilitário `com.anytypeview.DatabaseMigration` está no classpath de testes do Maven. Prepare-o com `mvn test-compile dependency:build-classpath -Dmdep.outputFile=target/cp.txt`. Use `target/test-classes`, `target/classes` e o conteúdo de `target/cp.txt` no classpath Java, separados por ponto e vírgula no Windows ou dois-pontos no macOS.

O utilitário recebe quatro argumentos em ordem, modo, URL JDBC, pasta do certificado de migração e arquivo SQLite. O modo `migrate` só aplica Flyway e ignora o último argumento. O modo `import` aplica Flyway e só importa em tabelas vazias. O modo `verify` compara em leitura, sem aplicar migrações. A comparação integral com a origem vale antes de qualquer sincronização posterior.

O papel `av_migrate` está com `NOLOGIN`. Para manutenção, habilite o login temporariamente pelo administrador local do contêiner, valide o IP autorizado no `pg_hba.conf` e use a credencial de `private/av_migrate` em diretório protegido. Desabilite o login e remova a cópia temporária da credencial ao terminar. Para testes de integração, recrie somente `av_trial` com proprietário `av_migrate`, conceda conexão ao cliente, aplique o esquema e `grants.sql`, defina `AV_TRIAL_CERT_DIR` para a pasta do certificado do cliente e execute `mvn test`. Sem essa variável os testes com o servidor são ignorados.
