# Plano de migração do Anytype View para PostgreSQL

**Estado em 27/12/2026** — Migração concluída no servidor e no Windows. A instalação e o teste no Mac ficaram para o usuário em uma próxima etapa. Consulte o [registro de execução e o procedimento de operação](postgresql.md). O texto abaixo preserva o plano inicial. A porta efetiva é `55432`, e a autenticação usa certificados individuais.

## Resultado esperado

Windows e macOS executam a mesma versão do Anytype View. Cada instalação consulta o Anytype local em `127.0.0.1:31009`, com sua própria chave, e acessa o mesmo banco `anytype_view` em `192.168.0.85:5432`. O servidor hospeda somente o PostgreSQL dessa solução. O dashboard continua local em cada computador.

O Anytype permanece como fonte de verdade. A migração abrange o histórico e as anotações do View. A modelagem do espaço Evolução Técnica e o contrato REST permanecem intactos, conforme as [decisões do MVP](../product/decisoes-mvp.md). Apenas a localização e a tecnologia da persistência mudam.

Recomendo PostgreSQL com Docker Compose para coordenar o acesso das duas instalações. Compartilhar o arquivo SQLite por SMB ou NFS introduziria [riscos de bloqueio e integridade documentados pelo SQLite](https://www.sqlite.org/useovernet.html). O uso do View passará a depender da disponibilidade da rede e do servidor. Uma falha de conexão deve gerar um erro claro, sem criar um histórico local paralelo.

## Inventário da origem

O arquivo encontrado em `%USERPROFILE%\.anytype-view\anytype-view.sqlite` ocupa cerca de 37 MiB. A inspeção somente leitura encontrou as migrações V001 a V005 aplicadas com sucesso, integridade válida, zero violações de chave estrangeira e totais de objetos consistentes por snapshot.

| Tabela | Linhas observadas | Ordem de carga |
| --- | ---: | ---: |
| `sync_run` | 72 | 1 |
| `daily_snapshot` | 19 | 2 |
| `snapshot_object` | 10.474 | 3 |
| `activity_day` | 49 | 4 |
| `observed_anytype_schema` | 0 | 5 |
| `study_pause_note` | 7 | 6 |

Os snapshots vão de 18/08/2026 a 09/10/2026. Repetir o inventário no momento da cópia definitiva. Usar os totais dessa cópia como critério de aceite.

## 1. Confirmar os pré-requisitos

- [ ] Conferir se o processo em uso no Windows aponta para o arquivo inventariado, inclusive eventuais substituições por `APP_DATABASE_URL`. Se houver uma base mais recente, identificar a origem correta antes de importar.
- [ ] Verificar se já existe histórico independente no Mac. Se houver, preservá-lo e resolver sobreposições de datas e anotações antes da troca. A carga proposta considera o Windows como origem única.
- [ ] Verificar se ambos os Anytypes estão sincronizados e apontam para o mesmo ID de espaço. Conferir objetos recentes nas duas máquinas.
- [ ] Confirmar acesso administrativo ao servidor, sistema operacional, Docker e Compose, espaço em disco, endereço estável, porta disponível e destino de backup fora do servidor. Identificar os endereços dos dois clientes para limitar o acesso.

## 2. Preparar o servidor

- [ ] Criar `compose.yaml` com a imagem oficial `postgres:16`, reinício `unless-stopped`, verificação de saúde por `pg_isready` e volume nomeado `anytype_view_pgdata` em [`/var/lib/postgresql/data`](https://hub.docker.com/_/postgres). Fixar a versão principal e planejar atualizações de manutenção.
- [ ] Publicar `192.168.0.85:5432:5432` se a porta estiver livre. Restringir as origens ao Windows e ao Mac nas regras efetivas do host e do PostgreSQL. Validar a restrição após a [publicação da porta pelo Docker](https://docs.docker.com/engine/network/port-publishing/). Sem encaminhamento no roteador.
- [ ] Criar o banco em UTF-8, uma credencial de administração/migração e outra para leitura e escrita da aplicação, sem privilégios administrativos. Manter segredos fora do Git e dos logs. Configurar [TLS com verificação da identidade do servidor](https://jdbc.postgresql.org/documentation/ssl/) e certificado válido para o IP ou nome usado pelos clientes.
- [ ] Testar conexão dos dois clientes e recusa de uma origem não autorizada. Gravar um dado de ensaio, recriar o contêiner mantendo o volume e confirmar a persistência. Usar uma base de ensaio separada da definitiva.

## 3. Adaptar e testar a aplicação

- [ ] No `pom.xml`, incluir o JDBC do PostgreSQL e o [módulo PostgreSQL do Flyway](https://documentation.red-gate.com/flyway/reference/database-driver-reference/postgresql-database). Reservar o driver SQLite para a importação. Manter a versão anterior do aplicativo disponível para reversão.
- [ ] Ajustar `application.yml` e `DataSourceConfig`. Hoje o driver é fixo em SQLite e o pool recebe apenas URL e driver, com limite de uma conexão. Usar a configuração padrão do Spring Boot para URL, usuário, senha, limites e tempos de espera. Manter `APP_DATABASE_URL` e propor `APP_DATABASE_USER` e `APP_DATABASE_PASSWORD`. Validar o carregamento pelo `run.bat` e pelo `run.sh`.
- [ ] Executar V001–V005 com Flyway em PostgreSQL vazio usando a credencial de migração. Reaproveitar o SQL existente se passar nos testes. Preservar inicialmente datas e JSON como texto e `archived` como inteiro. Evitar alterar scripts já aplicados. O Flyway cria seu próprio `flyway_schema_history` no destino. Desativar a execução automática nos clientes de uso diário se a migração for executada separadamente.
- [ ] Cobrir consultas do dashboard, edição de pausas e sincronização com testes de integração em PostgreSQL isolado. Testar as leituras do último snapshot durante uma substituição, pois o dashboard consulta o ID e os objetos em etapas distintas. Garantir uma leitura consistente.
- [ ] Em `SnapshotGatewayImpl`, proteger a substituição do snapshot e a atualização de `activity_day` com um [bloqueio transacional do PostgreSQL](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS) antes da primeira escrita. Se já houver gravação em andamento, avisar o segundo cliente e encerrar a tentativa sem alterações. Manter um snapshot por dia em `America/Sao_Paulo` e testar falha no meio da transação.
- [ ] Conferir o ID do espaço esperado antes de salvar. O bloqueio evita colisões de escrita, mas uma instalação desatualizada ainda pode substituir o snapshot em uma execução posterior. Sincronizar pelo computador cujo Anytype já recebeu as alterações recentes. Até lá, usar o dashboard apenas para consulta.

## 4. Ensaiar a transferência

- [ ] Criar uma cópia consistente com o mecanismo de backup do SQLite. Executar `PRAGMA integrity_check` e `PRAGMA foreign_key_check` na cópia. Registrar contagens, intervalo de datas e totais do painel.
- [ ] Preparar um importador de uso único que leia a cópia em modo somente leitura e grave no PostgreSQL em lotes, em uma transação. Recusar destino com dados de negócio. Usar colunas explícitas e a ordem do inventário. Preservar IDs, relações, nulos, datas, origens, hashes, JSON, textos e cores. Excluir `flyway_schema_history` da carga.
- [ ] Comparar todas as linhas por chave primária e coluna, além das contagens e datas. Conferir unicidade por dia, referências e `object_count` por snapshot. Em caso de divergência, desfazer a transação e corrigir a causa. Repetir o ensaio em destino vazio.
- [ ] Antes de sincronizar, comparar o dashboard e as anotações com a origem no mesmo dia. Em seguida, testar a sincronização alternada e simultânea nos dois computadores, edição de pausa visível após recarregar no outro e indisponibilidade do banco. Fazer esses testes de escrita somente no ensaio.

## 5. Fazer a troca definitiva

1. Encerrar o Anytype View nas duas máquinas e impedir novas gravações. Preservar a versão anterior, a configuração e o SQLite original.
2. Gerar um novo backup consistente do Windows e guardar uma segunda cópia fora da máquina. Repetir a validação da origem.
3. Aplicar o esquema no banco definitivo vazio, executar a importação ensaiada e repetir a comparação integral. Interromper a troca se houver divergência.
4. Gerar um backup com `pg_dump -Fc` e comprovar a [restauração com `pg_restore`](https://www.postgresql.org/docs/16/backup-dump.html) em outro banco. Conferir as seis tabelas restauradas.
5. Configurar o Windows e depois o Mac para o mesmo destino. Conferir o histórico e as pausas em ambos antes da primeira sincronização. Liberar as escritas após o aceite. Confirmar que uma sincronização real aparece no outro computador após recarregar o painel.
6. Agendar backup diário fora do volume, com retenção inicial sugerida de 14 dias e teste periódico de restauração. Atualizar as decisões do MVP e as instruções de execução para refletir a nova persistência.

## Reversão

**Antes de novas escritas**, parar os dois clientes, restaurar a versão e a configuração anteriores no Windows e reabrir o SQLite preservado. Manter o Anytype View fechado no Mac para evitar históricos divergentes.

**Depois de novas escritas**, parar ambos, salvar o PostgreSQL e identificar alterações desde a troca. Priorizar recuperar o serviço compartilhado. Se for preciso retornar ao SQLite, reconciliar as mudanças em uma cópia e validar novamente antes de reabrir. Voltar diretamente ao arquivo antigo perderia as alterações posteriores.
