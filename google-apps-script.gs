/**
 * Google Apps Script - Banco de dados (Google Sheets)
 * Sistema de Controle de Veículo - Grupo R Carvalho
 *
 * COMO USAR:
 * 1) Crie uma planilha no Google Sheets (ex.: "Controle Veículo - GRC")
 * 2) Vá em Extensões > Apps Script
 * 3) Cole todo este código no arquivo Code.gs (substitua o conteúdo)
 * 4) Clique em Implantar > Nova implantação
 * 5) Tipo: Aplicativo da Web
 * 6) Executar como: Eu
 * 7) Quem pode acessar: Qualquer pessoa (ou "Qualquer pessoa com o link")
 * 8) Copie a URL do Web App e cole em Configurações no sistema
 *
 * O script cria automaticamente as abas: Saidas, Motoristas, Manutencoes, Multas, Config
 */

const SHEETS = {
  Saidas: ['id','status','motoristaId','motoristaNome','dataSaida','horaSaida','kmInicial','origem','destino','finalidade','distanciaPrevistaKm','observacoesSaida','dataRetorno','horaRetorno','kmFinal','kmPercorrido','kmAdicional','distanciaTotalKm','houveAlteracaoTrajeto','pontosAdicionais','distanciaRecalculadaKm','descricaoAlteracao','observacoesRetorno','checklistItens','checklistAvarias','checklistSemAvarias','criadoEm','atualizadoEm'],
  Motoristas: ['id','nome','cpf','cnh','categoria','validadeCnh','telefone','setor','ativo','criadoEm','atualizadoEm','senhaHash'],
  Manutencoes: ['id','tipo','data','km','custo','oficina','observacoes','criadoEm','atualizadoEm'],
  Multas: ['id','data','hora','local','valor','pontos','descricao','motoristaId','motoristaNome','situacao','observacoes','criadoEm','atualizadoEm'],
  Config: ['sheetsUrl','baseAddress','empresa','veiculo','placa','modo','kmAtual','kmUltimaTrocaOleo','intervaloOleoKm','dataUltimaTrocaOleo','intervaloOleoMeses','kmUltimaRevisao','intervaloRevisaoKm','dataUltimaRevisao','intervaloRevisaoMeses','alertaAntecedenciaKm','alertaAntecedenciaDias','atualizadoEm']
};

function doGet(e) {
  try {
    ensureSheets_();
    const action = (e && e.parameter && e.parameter.action) || 'ping';
    if (action === 'ping') {
      return json_({ ok: true, message: 'Conectado ao Google Sheets.', timestamp: new Date().toISOString() });
    }
    if (action === 'listAll') {
      const data = {};
      Object.keys(SHEETS).forEach(name => { data[name] = readSheet_(name); });
      return json_({ ok: true, data, timestamp: new Date().toISOString() });
    }
    if (action === 'list') {
      const sheet = e.parameter.sheet;
      if (!SHEETS[sheet]) return json_({ ok: false, error: 'Aba inválida: ' + sheet });
      return json_({ ok: true, data: readSheet_(sheet) });
    }
    return json_({ ok: false, error: 'Ação GET desconhecida: ' + action });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  try {
    ensureSheets_();
    const body = parseBody_(e);
    const action = body.action;
    const sheet = body.sheet;
    const record = body.record || {};

    if (action === 'ping') return json_({ ok: true, message: 'pong' });

    if (action === 'syncAll') {
      const data = body.data || {};
      Object.keys(SHEETS).forEach(name => {
        if (Array.isArray(data[name])) replaceSheet_(name, data[name]);
      });
      return json_({ ok: true, message: 'Sincronização completa.' });
    }

    if (!SHEETS[sheet]) return json_({ ok: false, error: 'Aba inválida: ' + sheet });

    if (action === 'append') {
      appendRow_(sheet, record);
      return json_({ ok: true });
    }
    if (action === 'update') {
      updateRow_(sheet, record);
      return json_({ ok: true });
    }
    if (action === 'delete') {
      deleteRow_(sheet, body.id || record.id);
      return json_({ ok: true });
    }
    if (action === 'upsertConfig') {
      upsertConfig_(sheet, record);
      return json_({ ok: true });
    }

    return json_({ ok: false, error: 'Ação desconhecida: ' + action });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

// ---------- Helpers ----------

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSheets_() {
  const ss = ss_();
  Object.keys(SHEETS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.appendRow(SHEETS[name]);
      sh.getRange(1, 1, 1, SHEETS[name].length).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      // garante cabeçalhos
      const headers = SHEETS[name];
      const firstRow = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), headers.length)).getValues()[0];
      let changed = false;
      headers.forEach((h, i) => {
        if (String(firstRow[i] || '').trim() !== h) {
          sh.getRange(1, i + 1).setValue(h);
          changed = true;
        }
      });
      if (changed) {
        sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
        sh.setFrozenRows(1);
      }
    }
  });
}

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  try { return JSON.parse(e.postData.contents); }
  catch (err) { throw new Error('JSON inválido no corpo da requisição.'); }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function stampRecord_(record, headers) {
  const r = Object.assign({}, record || {});
  if (headers.indexOf('atualizadoEm') !== -1 && !r.atualizadoEm) {
    r.atualizadoEm = new Date().toISOString();
  }
  return r;
}

function readSheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) return [];
  const headers = SHEETS[name];
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const values = sh.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values
    .filter(row => row.some(v => v !== '' && v !== null && v !== undefined))
    .map(row => {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = normalizeValue_(row[i]); });
      return obj;
    });
}

const TZ_FIXA = 'America/Sao_Paulo';
const TEXT_DATE_FIELDS = ['dataSaida','dataRetorno','data','validadeCnh','dataUltimaTrocaOleo','dataUltimaRevisao'];
const TEXT_TIME_FIELDS = ['horaSaida','horaRetorno','hora'];

// Evita que o Sheets converta "10:00" ou "2026-12-24" em Date/hora
// e desloque o horário conforme o fuso da planilha/script.
function cellValue_(header, value) {
  if (value === undefined || value === null) return '';
  const isDate = TEXT_DATE_FIELDS.indexOf(header) !== -1;
  const isTime = TEXT_TIME_FIELDS.indexOf(header) !== -1;
  const s = String(value);
  if ((isDate && /^\d{4}-\d{2}-\d{2}/.test(s)) || (isTime && /^\d{2}:\d{2}/.test(s))) {
    return "'" + s; // apóstrophe inicial força texto na célula (não aparece no valor lido)
  }
  return value;
}

function normalizeValue_(v) {
  if (v instanceof Date) {
    // Sempre em Brasília, independente do fuso configurado no Apps Script
    return Utilities.formatDate(v, TZ_FIXA, "yyyy-MM-dd'T'HH:mm:ss");
  }
  if (v === true) return true;
  if (v === false) return false;
  return v === null || v === undefined ? '' : v;
}

function appendRow_(name, record) {
  const sh = ss_().getSheetByName(name);
  const headers = SHEETS[name];
  const rec = stampRecord_(record, headers);
  const row = headers.map(h => cellValue_(h, rec[h] !== undefined ? rec[h] : ''));
  sh.appendRow(row);
}

function updateRow_(name, record) {
  const sh = ss_().getSheetByName(name);
  const headers = SHEETS[name];
  const rec = stampRecord_(record, headers);
  const idCol = headers.indexOf('id') + 1;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) { appendRow_(name, rec); return; }

  if (idCol > 0) {
    const ids = sh.getRange(2, idCol, lastRow - 1, 1).getValues().map(r => String(r[0]));
    const idx = ids.indexOf(String(rec.id));
    if (idx >= 0) {
      const rowNum = idx + 2;
      const existing = sh.getRange(rowNum, 1, 1, headers.length).getValues()[0];
      const merged = headers.map((h, i) => cellValue_(h, rec[h] !== undefined ? rec[h] : existing[i]));
      sh.getRange(rowNum, 1, 1, headers.length).setValues([merged]);
      return;
    }
  }
  // se não encontrou, adiciona
  appendRow_(name, rec);
}

function deleteRow_(name, id) {
  const sh = ss_().getSheetByName(name);
  const headers = SHEETS[name];
  const idCol = headers.indexOf('id') + 1;
  if (idCol < 1) return;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return;
  const ids = sh.getRange(2, idCol, lastRow - 1, 1).getValues().map(r => String(r[0]));
  for (let i = ids.length - 1; i >= 0; i--) {
    if (ids[i] === String(id)) {
      sh.deleteRow(i + 2);
    }
  }
}

function upsertConfig_(name, record) {
  const sh = ss_().getSheetByName(name);
  const headers = SHEETS[name];
  const rec = stampRecord_(record, headers);
  const row = headers.map(h => cellValue_(h, rec[h] !== undefined ? rec[h] : ''));
  const lastRow = sh.getLastRow();
  if (lastRow < 2) {
    sh.appendRow(row);
  } else {
    sh.getRange(2, 1, 1, headers.length).setValues([row]);
    // remove linhas extras se houver
    if (lastRow > 2) {
      sh.deleteRows(3, lastRow - 2);
    }
  }
}

function replaceSheet_(name, records) {
  const sh = ss_().getSheetByName(name);
  const headers = SHEETS[name];
  const lastRow = sh.getLastRow();
  const lastCol = Math.max(sh.getLastColumn(), headers.length);

  // limpa dados antigos (mantém cabeçalho)
  if (lastRow > 1) {
    sh.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  }

  // garante cabeçalho
  sh.getRange(1, 1, 1, headers.length).setValues([headers]);

  if (!records || !records.length) return;

  const rows = records.map(r0 => {
    const rec = stampRecord_(r0, headers);
    return headers.map(h => cellValue_(h, rec[h] !== undefined ? rec[h] : ''));
  });
  sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
}
