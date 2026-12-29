# Controle de Veículo — Grupo R Carvalho

Sistema web para controle de uso do **Chevrolet Classic 2015 1.0** (frota interna), com registro de saídas, motoristas, manutenção/revisões, multas e integração com **Google Sheets** como banco de dados.

## O que o sistema resolve

- **Responsabilidade por uso do carro**: registra quem saiu, quando, com qual KM e para onde.
- **Multas**: ao registrar uma multa, o sistema sugere o motorista responsável com base no período da saída/retorno.
- **Manutenção preventiva**: controla troca de óleo e revisões (simples/geral) por **KM** e por **data**, exibindo alertas quando estiver próximo ou vencido.
- **Rastreabilidade**: histórico completo com filtros e exportação CSV.

## Funcionalidades

### 1. Painel
- KM atual registrado
- Saídas em aberto
- Alertas de troca de óleo / revisão (vencida ou próxima)
- Últimos registros

### 2. Nova saída (registro de saída)
Campos principais:
- **Acesso do motorista (obrigatório)**: o motorista informa **CPF + senha** e clica em **Entrar**. A senha é exigida **somente na tela Nova saída**; as telas administrativas (Painel, Motoristas, Manutenção, Multas, Histórico e Configurações) continuam livres. Após validar, o nome do motorista é liberado e selecionado automaticamente no campo abaixo (bloqueado contra alteração). Use **Trocar motorista** para encerrar o acesso.
  - **CPF não cadastrado**: abre a janela de cadastro rápido (Nome, CPF e **Senha** obrigatórios); ao salvar, o acesso já fica liberado.
  - **Motorista cadastrado antes da senha**: no primeiro acesso, o sistema pede que ele **defina sua senha** (mínimo 4 caracteres) e confirme; depois entra normalmente.
  - **Esqueci minha senha**: botão ao lado de **Entrar**. Informe o CPF cadastrado, defina e confirme uma nova senha (mín. 4 caracteres); ela é salva/sincronizada e você entra com a nova senha logo em seguida.
  - A senha fica salva como **hash com sal por CPF** na aba `Motoristas` (`senhaHash`), nunca em texto puro. Criada uma vez, ela é reutilizada nos próximos acessos (não pede para definir novamente ao fechar e reabrir a página). O administrador também pode redefinir editando o motorista na página **Motoristas** (deixar em branco mantém a atual).
- **Motorista (obrigatório)**: campo bloqueado preenchido automaticamente após o acesso, sempre com um **motorista cadastrado e ativo**. Não permite digitação livre. Se o motorista não estiver cadastrado, clique em **+ Cadastrar novo motorista** (abre janela de cadastro rápido com **Nome**, **CPF** e **Senha** obrigatórios) ou vá na página Motoristas; o sistema **não permite prosseguir** enquanto o motorista não estiver cadastrado e autenticado.
- KM atual/base (bloqueado; não precisa digitar; é o KM fixo atualizado na última chegada)
- **Novo KM (editável)**: campo logo acima do KM base bloqueado. Informe o novo KM e clique em **Atualizar KM** (ou pressione Enter). Ele substitui o KM atual/base exibido abaixo e, se houver saída em aberto, fecha essa saída com esse KM final.
- **Validação obrigatória:** o Novo KM precisa ser **maior** que o KM atual. Se for menor ou igual, o sistema bloqueia o registro, destaca o campo em vermelho e só libera após um valor válido.
- Data e hora da saída (preenchidas com o momento atual; podem ser ajustadas manualmente)
- Origem (endereço base configurável)
- Destino
- Finalidade
- Distância estimada (cálculo automático da rota)
- Observações da saída
- **Checklist do veículo antes da saída (obrigatório)**: o motorista marca os itens conferidos (documentos/chaves, pneus/estepe, freios, luzes, nível de óleo/água, combustível, carroceria/lataria/vidros, interior/limpeza) e **declara que não identificou avarias** ou **descreve as avarias/inconformidades encontradas**. O registro só é salvo após preencher o checklist. O checklist fica gravado na saída e sincronizado com a planilha.

Seção **Chegada / fechamento (consulta visual, bloqueada)**:
- Data de chegada
- Hora de chegada
- KM de chegada/final
- KM percorrido (automático)
- Observações da chegada

> O menu "Fechar saída" foi removido. O botão **Registrar chegada** no Painel/Histórico leva à tela Nova saída com o campo **Novo KM** em foco; ao atualizar, o KM base é substituído e a saída em aberto é fechada automaticamente.

### 3. Histórico
- Filtros por motorista, status, período e busca livre
- Ações para registrar chegada de saídas em aberto e excluir registros
- Exportação CSV

### 4. Motoristas
- **Nome completo, CPF e senha de acesso obrigatórios** (CPF validado e formatado `000.000.000-00`, senha mínima de 4 caracteres; não permite duplicidade de nome ou CPF)
- A senha é usada na tela **Nova saída** junto com o CPF; fica armazenada como hash (`senhaHash`) e sincronizada com a planilha
- Ao editar um motorista, **deixe o campo Senha em branco para manter a senha atual** ou digite uma nova para redefinir
- A coluna **Senha** na lista mostra `Ativa` ou `A definir` (motoristas antigos que ainda não criaram senha)
- Cadastro também de CNH, categoria, validade, telefone e setor
- Cadastro rápido direto na tela "Nova saída" quando o motorista não está na lista
- Status ativo/inativo (apenas ativos podem validar acesso e aparecer na seleção de saída)

### 5. Manutenção e revisões
- Configuração de intervalos (óleo/revisão por KM e meses)
- Antecedência do alerta (KM e dias)
- Registro de serviços (troca de óleo, revisão simples, revisão geral, etc.)
- Ao registrar troca de óleo/revisão, os indicadores são atualizados automaticamente
- **Alerta reforçado de troca de óleo**: cartão destacado no Painel, alerta no topo da página Manutenção e aviso na lista de alertas, com status "Próxima" ou "Vencida"

### 6. Multas
- Registro de data/hora/local/valor/pontos/descrição
- **Sugestão automática do responsável** cruzando data/hora da infração com as saídas
- Situação: Pendente, Em identificação, Assumida, Recorrida, Paga

### 7. Google Sheets (banco de dados)
- Sincronização com planilha via Google Apps Script (Web App)
- **A planilha é a fonte central:** ao abrir o sistema, ele carrega os dados dela; ao salvar algo, envia para ela; e atualiza automaticamente a cada **10 segundos**.
- Sincronização também dispara quando você volta para a aba do navegador, quando a janela recebe foco e quando a internet volta.
- Se uma gravação falhar, o sistema guarda uma pendência e publica os dados locais antes de puxar novamente (evita perder alterações feitas no celular).
- Botões de **Testar conexão**, **Atualizar da planilha** (puxar) e **Enviar dados locais** (publicar o que está neste navegador na planilha).
- Modo local (navegador) funciona mesmo sem planilha

## Estrutura de arquivos

```text
controle-veiculo/
├── index.html              # Interface do sistema
├── styles.css              # Estilos
├── app.js                  # Lógica do sistema
├── google-apps-script.gs   # Código para colar no Apps Script (backend da planilha)
└── README.md               # Este guia
```

## Como configurar o Google Sheets (banco de dados)

1. Crie uma planilha no Google Drive (ex.: **Controle Veículo - GRC**).
2. Abra a planilha e vá em **Extensões > Apps Script**.
3. Apague o conteúdo padrão e cole o código do arquivo `google-apps-script.gs`.
4. Clique em **Implantar > Nova implantação** (se já tiver uma implantação antiga, crie uma **Nova implantação** para usar o código atualizado).
   - Ao criar uma nova implantação, use a **nova URL** gerada no sistema em Configurações.
5. Selecione o tipo **Aplicativo da Web**.
6. Em **Executar como**: selecione sua conta.
7. Em **Quem pode acessar**: selecione **Qualquer pessoa** (ou "Qualquer pessoa com o link").
8. Autorize as permissões quando solicitado.
9. Copie a **URL do Web App** gerada.
10. No sistema, abra **Configurações** e cole a URL em **"URL do Web App (Apps Script)"**.
11. Clique em **Salvar configurações** e depois em **Testar conexão**.

> O script cria automaticamente as abas: `Saidas`, `Motoristas`, `Manutencoes`, `Multas`, `Config`.

## QR Code no painel do carro

A ideia é colar um QR Code no painel para o motorista abrir o sistema pelo celular e registrar a saída na hora.

1. Publique a pasta do sistema em um endereço fixo (opções simples):
   - **GitHub Pages** (gratuito)
   - **Netlify** (gratuito)
   - **Servidor interno** da empresa
2. Abra o sistema pelo link publicado e vá em **Configurações**.
3. Na seção **QR Code de acesso**, o sistema já gera um QR Code apontando para a tela **Nova saída** (`#/nova-saida`).
4. Clique em **Imprimir QR** (ou salve a imagem) e cole no painel do carro.

> Se você abrir o sistema localmente (arquivo no computador), o QR Code apontará para o caminho local. Para uso no celular, publique em um link acessível pela rede/internet.

## Cálculo automático de distância

- O botão **Calcular** (na saída) e **Recalcular rota** (no fechamento) usa serviços públicos do OpenStreetMap:
  - **Nominatim** (geocodificação do endereço)
  - **OSRM** (cálculo da rota)
- É necessário **internet** para o cálculo automático.
- Se o cálculo falhar (endereço incompleto/serviço indisponível), o sistema permite **informar a distância manualmente**.
- No fechamento, o sistema recalcula a rota considerando: `origem → destino → pontos adicionais → origem` (retorno). Você pode ajustar o KM adicional manualmente para refletir o trajeto real.

## Dica importante sobre multas

Para identificar o responsável com mais precisão:
- Sempre registre a **saída** ao pegar o carro.
- Sempre registre o **fechamento** ao retornar (KM final e hora).
- Ao cadastrar a multa, informe **data e hora** da infração para o sistema sugerir o motorista correto.

## Backup

Em **Configurações > Dados e backup**:
- **Exportar backup (JSON)**: baixa um arquivo com todos os dados locais.
- **Importar backup**: restaura os dados locais a partir de um JSON.
- **Exportar CSV** (no Histórico): exporta as saídas para planilha.

## Observações

- O sistema funciona em modo **local** (salva no navegador) mesmo sem Google Sheets.
- Quando o Google Sheets está configurado, os registros são enviados para a planilha (e você também pode usar "Sincronizar agora").
- Para uso multiusuário (várias pessoas no celular), publique o sistema em um link fixo e configure a URL do Apps Script.
- Recomendado: definir o **endereço base** (sede) nas Configurações para facilitar o cálculo de rota.


## Acesso rápido por extensão Chrome (opcional)

Se quiser abrir o sistema direto pela barra do navegador (sem digitar o link):

1. Abra o Chrome e entre em `chrome://extensions`.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar descompactada** e selecione a pasta `controle-veiculo` (onde está o `manifest.json`).
4. Clique no ícone da extensão na barra do Chrome para abrir o painel.
5. Configure a URL do Web App uma vez em **Configurações**; a sincronização funciona da mesma forma.

> A extensão é local (não publicada na Chrome Web Store). Para usar em vários computadores, instale a pasta em cada um ou, melhor, publique o sistema em um link fixo e abra pelo navegador/celular.


## Atualização do Google Apps Script (obrigatória para CPF, senha, checklist e horário)

A planilha central precisa das colunas **CPF** e **senhaHash** (aba `Motoristas`) e **checklistItens**, **checklistSemAvarias**, **checklistAvarias** (aba `Saidas`; a coluna antiga `checklistObs` foi substituída por `checklistSemAvarias`). A versão atual também grava **datas e horas como texto** e força o fuso `America/Sao_Paulo`, evitando que o Sheets some +3 horas ao ler `10:00` de volta:

1. Google Sheets → **Extensões > Apps Script** → substitua o conteúdo por `google-apps-script.gs`.
2. **Implantar > Nova implantação** → **Aplicativo da Web** (Executar como: **Eu**; Quem pode acessar: **Qualquer pessoa**).
3. Copie a nova URL `/exec` e cole em **Configurações** no sistema, se mudar.
4. Publique novamente a pasta `controle-veiculo/` no link compartilhado e dê **atualização forçada** (Ctrl+F5 no computador / limpar cache no celular) para todos os usuários usarem a versão com senha e horário corrigido.

> Se o Apps Script antigo ainda estiver ativo (sem a coluna `senhaHash`), o sistema avisa em **Configurações** para reimplantar; as senhas já criadas neste aparelho são preservadas e publicadas na planilha assim que a nova implantação entrar no ar. Registros antigos cuja hora já foi gravada com deslocamento na planilha precisam ser corrigidos manualmente na aba `Saidas`.
