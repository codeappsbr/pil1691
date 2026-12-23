/**
 * Controle de Veículo - Grupo R Carvalho
 * Classic 2015 1.0
 * Armazena dados no localStorage e sincroniza com Google Sheets via Apps Script.
 */

(() => {
  'use strict';

  // -------------------- Constantes / Estado --------------------
  const STORAGE_KEY = 'grc_controle_veiculo_v1';
  const PENDING_PUSH_KEY = 'grc_pending_push_v1';
  const SHEETS_TIMEOUT_MS = 15000;
  const AUTO_SYNC_MS = 10000;

  let syncInFlight = false;
  let pendingPush = false;
  try {
    pendingPush = localStorage.getItem(PENDING_PUSH_KEY) === '1';
  } catch {
    pendingPush = false;
  }

  function setPendingPush(v) {
    pendingPush = !!v;
    try {
      localStorage.setItem(PENDING_PUSH_KEY, pendingPush ? '1' : '0');
    } catch {
      // ignora erro de armazenamento
    }
  }

  const DEFAULT_SHEETS_URL = 'https://script.google.com/macros/s/AKfycby1habH_Jb9iVbvu6MEoUkj8qmq1lUgbVoKSaPk_r14tvPCMGpynTAGprz63-Nb_4RZiQ/exec';

  const defaultConfig = {
    sheetsUrl: DEFAULT_SHEETS_URL,
    baseAddress: 'Av. Dep. Paulo Ferraz, 4888 - Livramento, Teresina - PI, 64045-680',
    empresa: 'Grupo R Carvalho',
    veiculo: 'Classic 2015 1.0',
    placa: 'PIL 1691',
    modo: 'auto', // auto | local | sheets
    kmAtual: 0,
    kmUltimaTrocaOleo: 0,
    intervaloOleoKm: 10000,
    dataUltimaTrocaOleo: '',
    intervaloOleoMeses: 6,
    kmUltimaRevisao: 0,
    intervaloRevisaoKm: 10000,
    dataUltimaRevisao: '',
    intervaloRevisaoMeses: 12,
    alertaAntecedenciaKm: 500,
    alertaAntecedenciaDias: 15
  };

  const defaultData = () => ({
    drivers: [],
    trips: [],
    maintenances: [],
    fines: [],
    config: { ...defaultConfig }
  });

  let db = loadLocal();

  // -------------------- Utilitários --------------------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function hasVal(v) {
    return v !== '' && v !== null && v !== undefined;
  }

  function setValueSafe(id, value) {
    const el = $(id);
    if (el) el.value = value;
  }

  function uid(prefix = 'id') {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

   function todayISO() {
    // Fixo em Brasília para evitar diferença de fuso entre aparelhos
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const get = (t) => parts.find(p => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  }

  function nowTimeHM() {
    // Fixo em Brasília para evitar diferença de fuso entre aparelhos
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date());
    const get = (t) => parts.find(p => p.type === t)?.value || '00';
    return `${get('hour')}:${get('minute')}`;
  }

  function sanitizeTimeHM(v) {
    const m = String(v || '').match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : nowTimeHM();
  }

  function toNumber(v) {
    if (v === null || v === undefined || v === '') return 0;
    const raw = String(v).trim().replace(/\s+/g, '');
    const normalized = /^\d{1,3}(\.\d{3})+$/.test(raw)
      ? raw.replace(/\./g, '')
      : raw.replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  }

  function parseKmValue(raw) {
    const str = String(raw ?? '').trim();
    if (!str) return null;
    const n = toNumber(str);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function onlyDigits(v) {
    return String(v || '').replace(/\D+/g, '');
  }

  function formatCpf(v) {
    const d = onlyDigits(v).slice(0, 11);
    if (!d) return '';
    if (d.length <= 3) return d;
    if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
    if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  }

  function isValidCpf(v) {
    const d = onlyDigits(v);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
    let check1 = (sum * 10) % 11;
    if (check1 === 10) check1 = 0;
    if (check1 !== Number(d[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(d[i]) * (11 - i);
    let check2 = (sum * 10) % 11;
    if (check2 === 10) check2 = 0;
    return check2 === Number(d[10]);
  }

  function fmtKm(v) {
    return toNumber(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  }

  function fmtKmUnit(v) {
    return fmtKm(v) + ' km';
  }

  function fmtMoney(v) {
    return toNumber(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtDateBR(iso) {
    if (!iso) return '—';
    const p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return iso;
    return `${p[2]}/${p[1]}/${p[0]}`;
  }

  function fmtDateTimeBR(isoDate, time) {
    if (!isoDate) return '—';
    return fmtDateBR(isoDate) + (time ? ' ' + time : '');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseDateTime(isoDate, time) {
    if (!isoDate) return null;
    const t = time && /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : '00:00';
    const d = new Date(`${isoDate}T${t}:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function daysBetween(fromISO, toISO) {
    const a = parseDateTime(fromISO, '00:00');
    const b = parseDateTime(toISO, '00:00');
    if (!a || !b) return null;
    return Math.round((b - a) / 86400000);
  }

  function addMonths(isoDate, months) {
    if (!isoDate || !months) return '';
    const d = new Date(isoDate + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return '';
    d.setMonth(d.getMonth() + Number(months));
    const off = d.getTimezoneOffset();
    return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
  }

  function normalizeStr(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function toast(message, type = 'info') {
    const container = $('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 180);
    }, 3200);
  }

  function confirmAction(message) {
    return window.confirm(message);
  }

  function showKmError(message) {
    toast(message, 'error');
    const el = $('novoKm') || $('saidaKmAtualNovo');
    if (!el) return;
    el.classList.add('input-error');
    el.setCustomValidity(message);
    el.focus();
    if (typeof el.reportValidity === 'function') el.reportValidity();
  }

  function clearKmError() {
    const el = $('novoKm') || $('saidaKmAtualNovo');
    if (!el) return;
    el.classList.remove('input-error');
    el.setCustomValidity('');
  }

  // -------------------- Persistência local --------------------
  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultData();
      const parsed = JSON.parse(raw);
      const savedCfg = parsed.config || {};
      const mergedCfg = {
        ...defaultConfig,
        ...savedCfg,
        sheetsUrl: (savedCfg.sheetsUrl || '').trim() || defaultConfig.sheetsUrl,
        baseAddress: (savedCfg.baseAddress || '').trim() || defaultConfig.baseAddress,
        empresa: (savedCfg.empresa || '').trim() || defaultConfig.empresa,
        veiculo: (savedCfg.veiculo || '').trim() || defaultConfig.veiculo,
        placa: (savedCfg.placa || '').trim() || defaultConfig.placa,
        modo: savedCfg.modo || defaultConfig.modo
      };
      return migrateData({
        drivers: Array.isArray(parsed.drivers) ? parsed.drivers : [],
        trips: Array.isArray(parsed.trips) ? parsed.trips : [],
        maintenances: Array.isArray(parsed.maintenances) ? parsed.maintenances : [],
        fines: Array.isArray(parsed.fines) ? parsed.fines : [],
        config: mergedCfg
      });
    } catch (e) {
      console.warn('Erro ao carregar dados locais:', e);
      return defaultData();
    }
  }

  function migrateData(data) {
    const out = data || {};
    out.drivers = (Array.isArray(out.drivers) ? out.drivers : []).map(d => ({
      ...d,
      cpf: formatCpf(d.cpf || '')
    }));
    out.trips = (Array.isArray(out.trips) ? out.trips : []).map(t => ({
      ...t,
      checklistItens: asStr(t.checklistItens || ''),
      checklistSemAvarias: asBool(t.checklistSemAvarias, false),
      checklistAvarias: asStr(t.checklistAvarias || '')
    }));
    return out;
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      console.warn('Erro ao salvar dados locais:', e);
    }
  }

  function setAndPersist(mutator) {
    mutator(db);
    saveLocal();
    refreshAll();
  }

  // -------------------- API Google Sheets (Apps Script) --------------------
  function getSheetsUrl() {
    const raw = (db.config.sheetsUrl || '').trim();
    return raw.startsWith('COLAR_AQUI_') ? '' : raw;
  }

  function sheetsEnabled() {
    const mode = db.config.modo || 'auto';
    if (mode === 'local') return false;
    return !!getSheetsUrl();
  }
  function describeMode() {
    if (!getSheetsUrl()) return 'Modo local (navegador) ? URL do Google Sheets n?o configurada';
    if (db.config.modo === 'local') return 'Modo local (Sheets configurado, mas desativado)';
    if (db.config.modo === 'sheets') return 'Modo Google Sheets';
    return 'Modo autom?tico (local + Google Sheets)';
  }


  async function fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SHEETS_TIMEOUT_MS);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Tempo esgotado ao conectar com o Google Sheets.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sheetsRequest(payload) {
    const url = getSheetsUrl();
    if (!url) throw new Error('URL do Apps Script não configurada.');
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      const snippet = String(text || '').slice(0, 120).replace(/\s+/g, ' ').trim();
      throw new Error('Resposta inválida do Apps Script.' + (snippet ? ' Retorno: ' + snippet : ''));
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || ('Erro HTTP ' + res.status));
    }
    return data;
  }

  async function sheetsPing() {
    const url = getSheetsUrl();
    if (!url) throw new Error('URL não configurada.');
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetchWithTimeout(`${url}${sep}action=ping&_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Falha no ping.');
    return data;
  }

  async function syncToSheets(action, sheet, record) {
    if (!sheetsEnabled()) return { skipped: true };
    try {
      const payloadRecord = action === 'upsertConfig'
        ? { ...record, atualizadoEm: new Date().toISOString() }
        : record;
      const result = await sheetsRequest({ action, sheet, record: payloadRecord });
      setPendingPush(false);
      return result;
    } catch (err) {
      setPendingPush(true);
      throw err;
    }
  }

  async function syncDeleteToSheets(sheet, id) {
    if (!sheetsEnabled()) return { skipped: true };
    try {
      const result = await sheetsRequest({ action: 'delete', sheet, id });
      setPendingPush(false);
      return result;
    } catch (err) {
      setPendingPush(true);
      throw err;
    }
  }

  async function pushAllToSheets() {
    if (!getSheetsUrl()) throw new Error('Configure a URL do Apps Script primeiro.');
    try {
      const result = await sheetsRequest({
        action: 'syncAll',
        data: {
          Motoristas: db.drivers,
          Saidas: db.trips,
          Manutencoes: db.maintenances,
          Multas: db.fines,
          Config: [{ ...db.config, atualizadoEm: new Date().toISOString() }]
        }
      });
      setPendingPush(false);
      return result;
    } catch (err) {
      setPendingPush(true);
      throw err;
    }
  }

  async function pullFromSheets() {
    if (!getSheetsUrl()) throw new Error('Configure a URL do Apps Script primeiro.');
    const url = getSheetsUrl();
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetchWithTimeout(`${url}${sep}action=listAll&_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Resposta inválida do Apps Script ao listar dados.');
    }
    if (!res.ok || data.ok === false) throw new Error(data.error || ('Erro HTTP ' + res.status));
    return data.data || {};
  }

  function asBool(v, def = true) {
    if (typeof v === 'boolean') return v;
    const s = String(v ?? '').trim().toLowerCase();
    if (['true', '1', 'sim'].includes(s)) return true;
    if (['false', '0', 'nao', 'não'].includes(s)) return false;
    return def;
  }

  function asStr(v) {
    return v === null || v === undefined ? '' : String(v);
  }

  function asNum(v) {
    if (!hasVal(v)) return '';
    const n = toNumber(v);
    return Number.isFinite(n) ? n : '';
  }

  function normalizeSheetDate(v) {
    if (!hasVal(v)) return '';
    if (typeof v === 'object' && v instanceof Date) {
      const off = v.getTimezoneOffset();
      return new Date(v.getTime() - off * 60000).toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime()) && s.includes('T')) {
      const off = d.getTimezoneOffset();
      return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
    }
    return s;
  }

  function normalizeSheetTime(v) {
    if (!hasVal(v)) return '';
    const m = String(v).trim().match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : String(v).trim();
  }

  function normalizeFromSheets(raw) {
    const drivers = Array.isArray(raw.Motoristas) ? raw.Motoristas.map(r => ({
      id: asStr(r.id),
      nome: asStr(r.nome),
      cpf: formatCpf(asStr(r.cpf)),
      cnh: asStr(r.cnh),
      categoria: asStr(r.categoria),
      validadeCnh: normalizeSheetDate(r.validadeCnh),
      telefone: asStr(r.telefone),
      setor: asStr(r.setor),
      ativo: asBool(r.ativo, true),
      criadoEm: asStr(r.criadoEm),
      atualizadoEm: asStr(r.atualizadoEm)
    })).filter(r => r.id && r.nome) : [];

    const trips = Array.isArray(raw.Saidas) ? raw.Saidas.map(r => ({
      id: asStr(r.id),
      status: asStr(r.status) || 'Aberta',
      motoristaId: asStr(r.motoristaId),
      motoristaNome: asStr(r.motoristaNome),
      dataSaida: normalizeSheetDate(r.dataSaida),
      horaSaida: normalizeSheetTime(r.horaSaida),
      kmInicial: asNum(r.kmInicial),
      origem: asStr(r.origem),
      destino: asStr(r.destino),
      finalidade: asStr(r.finalidade),
      distanciaPrevistaKm: asNum(r.distanciaPrevistaKm),
      observacoesSaida: asStr(r.observacoesSaida),
      dataRetorno: normalizeSheetDate(r.dataRetorno),
      horaRetorno: normalizeSheetTime(r.horaRetorno),
      kmFinal: asNum(r.kmFinal),
      kmPercorrido: asNum(r.kmPercorrido),
      kmAdicional: asNum(r.kmAdicional),
      distanciaTotalKm: asNum(r.distanciaTotalKm),
      houveAlteracaoTrajeto: asBool(r.houveAlteracaoTrajeto, false),
      pontosAdicionais: asStr(r.pontosAdicionais),
      distanciaRecalculadaKm: asNum(r.distanciaRecalculadaKm),
      descricaoAlteracao: asStr(r.descricaoAlteracao),
      observacoesRetorno: asStr(r.observacoesRetorno),
      checklistItens: asStr(r.checklistItens),
      checklistSemAvarias: asBool(r.checklistSemAvarias, false),
      checklistAvarias: asStr(r.checklistAvarias),
      criadoEm: asStr(r.criadoEm),
      atualizadoEm: asStr(r.atualizadoEm)
    })).filter(r => r.id) : [];

    const maintenances = Array.isArray(raw.Manutencoes) ? raw.Manutencoes.map(r => ({
      id: asStr(r.id),
      tipo: asStr(r.tipo),
      data: normalizeSheetDate(r.data),
      km: asNum(r.km),
      custo: asNum(r.custo),
      oficina: asStr(r.oficina),
      observacoes: asStr(r.observacoes),
      criadoEm: asStr(r.criadoEm),
      atualizadoEm: asStr(r.atualizadoEm)
    })).filter(r => r.id) : [];

    const fines = Array.isArray(raw.Multas) ? raw.Multas.map(r => ({
      id: asStr(r.id),
      data: normalizeSheetDate(r.data),
      hora: normalizeSheetTime(r.hora),
      local: asStr(r.local),
      valor: asNum(r.valor),
      pontos: asNum(r.pontos),
      descricao: asStr(r.descricao),
      motoristaId: asStr(r.motoristaId),
      motoristaNome: asStr(r.motoristaNome),
      situacao: asStr(r.situacao) || 'Pendente',
      observacoes: asStr(r.observacoes),
      criadoEm: asStr(r.criadoEm),
      atualizadoEm: asStr(r.atualizadoEm)
    })).filter(r => r.id) : [];

    const cfgRaw = Array.isArray(raw.Config) && raw.Config[0] ? raw.Config[0] : null;
    const config = cfgRaw ? {
      ...db.config,
      sheetsUrl: db.config.sheetsUrl,
      modo: db.config.modo,
      baseAddress: hasVal(cfgRaw.baseAddress) ? asStr(cfgRaw.baseAddress) : db.config.baseAddress,
      empresa: hasVal(cfgRaw.empresa) ? asStr(cfgRaw.empresa) : db.config.empresa,
      veiculo: hasVal(cfgRaw.veiculo) ? asStr(cfgRaw.veiculo) : db.config.veiculo,
      placa: hasVal(cfgRaw.placa) ? asStr(cfgRaw.placa) : db.config.placa,
      kmAtual: hasVal(cfgRaw.kmAtual) ? toNumber(cfgRaw.kmAtual) : toNumber(db.config.kmAtual),
      kmUltimaTrocaOleo: hasVal(cfgRaw.kmUltimaTrocaOleo) ? toNumber(cfgRaw.kmUltimaTrocaOleo) : toNumber(db.config.kmUltimaTrocaOleo),
      intervaloOleoKm: hasVal(cfgRaw.intervaloOleoKm) ? toNumber(cfgRaw.intervaloOleoKm) : toNumber(db.config.intervaloOleoKm),
      dataUltimaTrocaOleo: hasVal(cfgRaw.dataUltimaTrocaOleo) ? normalizeSheetDate(cfgRaw.dataUltimaTrocaOleo) : db.config.dataUltimaTrocaOleo,
      intervaloOleoMeses: hasVal(cfgRaw.intervaloOleoMeses) ? toNumber(cfgRaw.intervaloOleoMeses) : toNumber(db.config.intervaloOleoMeses),
      kmUltimaRevisao: hasVal(cfgRaw.kmUltimaRevisao) ? toNumber(cfgRaw.kmUltimaRevisao) : toNumber(db.config.kmUltimaRevisao),
      intervaloRevisaoKm: hasVal(cfgRaw.intervaloRevisaoKm) ? toNumber(cfgRaw.intervaloRevisaoKm) : toNumber(db.config.intervaloRevisaoKm),
      dataUltimaRevisao: hasVal(cfgRaw.dataUltimaRevisao) ? normalizeSheetDate(cfgRaw.dataUltimaRevisao) : db.config.dataUltimaRevisao,
      intervaloRevisaoMeses: hasVal(cfgRaw.intervaloRevisaoMeses) ? toNumber(cfgRaw.intervaloRevisaoMeses) : toNumber(db.config.intervaloRevisaoMeses),
      alertaAntecedenciaKm: hasVal(cfgRaw.alertaAntecedenciaKm) ? toNumber(cfgRaw.alertaAntecedenciaKm) : 0,
      alertaAntecedenciaDias: hasVal(cfgRaw.alertaAntecedenciaDias) ? toNumber(cfgRaw.alertaAntecedenciaDias) : 0
    } : db.config;

    return { drivers, trips, maintenances, fines, config };
  }

  function dataSignature(data) {
    return JSON.stringify({
      drivers: data.drivers,
      trips: data.trips,
      maintenances: data.maintenances,
      fines: data.fines,
      config: { ...data.config, atualizadoEm: '' }
    });
  }

  async function pullFromSheetsAndApply({ silent = false, skipIfSame = false } = {}) {
    if (!sheetsEnabled()) {
      if (!silent) toast('Google Sheets não está configurado/ativo.', 'warn');
      return false;
    }
    const raw = await pullFromSheets();
    const normalized = normalizeFromSheets(raw);

    const sheetHasData = normalized.drivers.length || normalized.trips.length || normalized.maintenances.length || normalized.fines.length;
    const localHasData = db.drivers.length || db.trips.length || db.maintenances.length || db.fines.length;
    if (!sheetHasData && localHasData) {
      if (!silent) setSyncStatus('Planilha vazia. Use "Enviar dados locais" para publicar.', false);
      return false;
    }

    const nextConfig = {
      ...db.config,
      ...normalized.config,
      sheetsUrl: db.config.sheetsUrl,
      modo: db.config.modo
    };
    const next = {
      drivers: normalized.drivers,
      trips: normalized.trips,
      maintenances: normalized.maintenances,
      fines: normalized.fines,
      config: nextConfig
    };

    if (skipIfSame && dataSignature(next) === dataSignature(db)) {
      setSyncStatus('Sincronizado com a planilha em ' + new Date().toLocaleTimeString('pt-BR') + '.', false);
      return true;
    }

    db.drivers = next.drivers;
    db.trips = next.trips;
    db.maintenances = next.maintenances;
    db.fines = next.fines;
    db.config = nextConfig;
    saveLocal();
    refreshAll();
    setSyncStatus('Dados atualizados da planilha em ' + new Date().toLocaleTimeString('pt-BR') + '.', false);
    return true;
  }

  function setSyncStatus(msg, isError) {
    const el = $('syncStatus');
    if (el) {
      el.textContent = msg;
      el.style.color = isError ? '#b33a2e' : '';
    }
    const foot = $('footerSync');
    if (foot) foot.textContent = msg;
  }

  // -------------------- Navegação --------------------
  const pageTitles = {
    'painel': 'Painel',
    'nova-saida': 'Nova saída',
    'historico': 'Histórico',
    'motoristas': 'Motoristas',
    'manutencao': 'Manutenção',
    'multas': 'Multas',
    'config': 'Configurações'
  };

  function openSidebar() {
    $('sidebar')?.classList.add('open');
    $('sidebarOverlay')?.classList.add('show');
    $('menuToggle')?.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    $('sidebar')?.classList.remove('open');
    $('sidebarOverlay')?.classList.remove('show');
    $('menuToggle')?.setAttribute('aria-expanded', 'false');
  }

  function goToPage(page) {
    let target = page || 'painel';
    if (target === 'fechar-saida' || target === 'fechar') target = 'nova-saida';
    if (!pageTitles[target]) target = 'painel';

    $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === target));
    $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + target));
    const titleEl = $('pageTitle');
    if (titleEl) titleEl.textContent = pageTitles[target];
    closeSidebar();

    if (target === 'nova-saida') prepareNovaSaidaForm();
    if (target === 'historico') renderHistorico();
    if (target === 'motoristas') renderMotoristas();
    if (target === 'manutencao') { renderManutencaoBannerOnly(); renderManutencaoTable(); }
    if (target === 'multas') { renderMultas(); refreshMultaSugestao(); }
    if (target === 'config') renderConfig();

    const hash = '#/' + target;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleHash() {
    const hash = (location.hash || '').replace(/^#\/?/, '').toLowerCase();
    const map = {
      'saida': 'nova-saida',
      'nova-saida': 'nova-saida',
      'novasaida': 'nova-saida',
      'fechar': 'nova-saida',
      'fechar-saida': 'nova-saida',
      'historico': 'historico',
      'motoristas': 'motoristas',
      'manutencao': 'manutencao',
      'multas': 'multas',
      'config': 'config',
      'configuracoes': 'config',
      'painel': 'painel'
    };
    goToPage(map[hash] || 'painel');
  }

  // -------------------- Cálculos / Consultas --------------------
  function getCurrentKm() {
    return toNumber(db.config.kmAtual);
  }

  function getOpenTrips() {
    return db.trips
      .filter(t => t.status === 'Aberta')
      .sort((a, b) => (parseDateTime(a.dataSaida, a.horaSaida)?.getTime() || 0) - (parseDateTime(b.dataSaida, b.horaSaida)?.getTime() || 0));
  }

  function getLatestOpenTrip() {
    const open = getOpenTrips();
    return open.length ? open[open.length - 1] : null;
  }

  function getTripDriverName(t) {
    if (!t) return '—';
    if (t.motoristaNome) return t.motoristaNome;
    const d = db.drivers.find(x => x.id === t.motoristaId);
    return d ? d.nome : '—';
  }

  function calcTripTotal(t) {
    if (!hasVal(t.kmFinal)) return null;
    const base = Math.max(0, toNumber(t.kmFinal) - toNumber(t.kmInicial));
    return base + toNumber(t.kmAdicional);
  }

  function computeMaintenanceStatus() {
    const cfg = db.config;
    const kmAtual = getCurrentKm();
    const today = todayISO();
    const antKm = toNumber(cfg.alertaAntecedenciaKm);
    const antDias = toNumber(cfg.alertaAntecedenciaDias);

    function buildStatus({ name, lastKm, intervalKm, lastDate, intervalMonths }) {
      const nextKm = (toNumber(lastKm) && toNumber(intervalKm)) ? toNumber(lastKm) + toNumber(intervalKm) : null;
      const nextDate = (lastDate && toNumber(intervalMonths)) ? addMonths(lastDate, toNumber(intervalMonths)) : null;
      let level = (nextKm !== null || nextDate) ? 'ok' : 'none';
      const reason = [];

      if (nextKm !== null) {
        const rem = nextKm - kmAtual;
        if (rem <= 0) { level = 'due'; reason.push(`venceu por ${fmtKm(Math.abs(rem))} km`); }
        else if (rem <= antKm) { if (level !== 'due') level = 'warn'; reason.push(`faltam ${fmtKm(rem)} km`); }
        else reason.push(`faltam ${fmtKm(rem)} km`);
      }
      if (nextDate) {
        const remDays = daysBetween(today, nextDate);
        if (remDays !== null) {
          if (remDays < 0) { level = 'due'; reason.push(`venceu há ${Math.abs(remDays)} dia(s)`); }
          else if (remDays <= antDias) { if (level !== 'due') level = 'warn'; reason.push(`faltam ${remDays} dia(s)`); }
          else reason.push(`faltam ${remDays} dia(s)`);
        }
      }
      return { name, nextKm, nextDate, level, reason: reason.join(' · ') };
    }

    return {
      oil: buildStatus({
        name: 'Troca de óleo',
        lastKm: cfg.kmUltimaTrocaOleo,
        intervalKm: cfg.intervaloOleoKm,
        lastDate: cfg.dataUltimaTrocaOleo,
        intervalMonths: cfg.intervaloOleoMeses
      }),
      review: buildStatus({
        name: 'Revisão (simples/geral)',
        lastKm: cfg.kmUltimaRevisao,
        intervalKm: cfg.intervaloRevisaoKm,
        lastDate: cfg.dataUltimaRevisao,
        intervalMonths: cfg.intervaloRevisaoMeses
      }),
      kmAtual
    };
  }

  // -------------------- Renderização --------------------
  function refreshAll() {
    fillDriverSelects();
    renderDashboard();
    renderFooter();
    if ($('page-historico')?.classList.contains('active')) renderHistorico();
    if ($('page-motoristas')?.classList.contains('active')) renderMotoristas();
    if ($('page-manutencao')?.classList.contains('active')) { renderManutencaoBannerOnly(); renderManutencaoTable(); }
    if ($('page-multas')?.classList.contains('active')) { renderMultas(); refreshMultaSugestao(); }
    if ($('page-config')?.classList.contains('active')) renderConfig();
    if ($('page-nova-saida')?.classList.contains('active')) prepareNovaSaidaForm();
  }

  function renderFooter() {
    const el = $('footerVehicle');
    if (el) {
      el.textContent = `${db.config.empresa || 'Grupo R Carvalho'} · ${db.config.veiculo || 'Classic 2015 1.0'}${db.config.placa ? ' · ' + db.config.placa : ''}`;
    }
  }

  function oilAlertText(item) {
    let text = 'Providencie a troca de óleo. ';
    if (item.nextKm) text += 'KM previsto: ' + fmtKmUnit(item.nextKm) + '. ';
    if (item.nextDate) text += 'Data prevista: ' + fmtDateBR(item.nextDate) + '. ';
    return text + item.reason;
  }

  function renderManutencaoBannerOnly() {
    const { oil } = computeMaintenanceStatus();
    const banner = $('oilAlertBanner');
    if (!banner) return;
    banner.className = 'oil-alert-banner';
    if (oil.level !== 'warn' && oil.level !== 'due') {
      banner.innerHTML = '';
      return;
    }
    banner.classList.add('show', 'level-' + oil.level);
    banner.innerHTML = `
      <div class="oil-alert-banner-icon">!</div>
      <div>
        <p class="oil-alert-banner-title">${oil.level === 'due' ? 'Troca de óleo vencida' : 'Troca de óleo próxima'}</p>
        <p class="oil-alert-banner-text">${escapeHtml(oilAlertText(oil))}</p>
      </div>
    `;
  }

  function renderDashboard() {
    const { oil, review, kmAtual } = computeMaintenanceStatus();
    const openTrips = getOpenTrips();

    setValueSafe('statKm', '');
    if ($('statKm')) $('statKm').textContent = kmAtual ? fmtKm(kmAtual) : '—';
    if ($('sideVehicleKm')) $('sideVehicleKm').textContent = 'KM atual: ' + (kmAtual ? fmtKm(kmAtual) : '—');
    if ($('statOpen')) $('statOpen').textContent = String(openTrips.length);

    if ($('statOil')) $('statOil').textContent = oil.nextKm ? fmtKmUnit(oil.nextKm) : (oil.nextDate ? fmtDateBR(oil.nextDate) : '—');
    if ($('statOilMeta')) $('statOilMeta').textContent = oil.reason || 'Configure em Manutenção';
    const oilCard = $('statOilCard');
    if (oilCard) {
      oilCard.classList.remove('level-warn', 'level-due');
      if (oil.level === 'warn' || oil.level === 'due') oilCard.classList.add('level-' + oil.level);
    }
    if ($('statOilAlert')) {
      $('statOilAlert').textContent = oil.level === 'due' ? 'TROCA DE ÓLEO VENCIDA' : (oil.level === 'warn' ? 'TROCA DE ÓLEO PRÓXIMA' : '');
    }

    renderManutencaoBannerOnly();

    if ($('statReview')) $('statReview').textContent = review.nextKm ? fmtKmUnit(review.nextKm) : (review.nextDate ? fmtDateBR(review.nextDate) : '—');
    if ($('statReviewMeta')) $('statReviewMeta').textContent = review.reason || 'Configure em Manutenção';

    const alerts = [];
    [oil, review].forEach(item => {
      if (item.level === 'due' || item.level === 'warn') {
        alerts.push({
          type: item.level === 'due' ? 'danger' : 'warn',
          title: `${item.name} ${item.level === 'due' ? 'vencida' : 'próxima'}`,
          text: item.name === 'Troca de óleo' ? oilAlertText(item) : item.reason
        });
      }
    });
    if (openTrips.length) {
      const names = openTrips.map(t => escapeHtml(getTripDriverName(t))).join(', ');
      alerts.push({
        type: 'info',
        title: `${openTrips.length} saída(s) em aberto`,
        text: `Responsável atual: ${names}. Será encerrada automaticamente quando o próximo motorista registrar nova saída.`
      });
    }
    const pendingFines = db.fines.filter(f => f.situacao === 'Pendente' || f.situacao === 'Em identificação').length;
    if (pendingFines) {
      alerts.push({ type: 'warn', title: `${pendingFines} multa(s) pendente(s)`, text: 'Vincule ao motorista responsável pela data/hora.' });
    }
    if ($('alertStack')) {
      $('alertStack').innerHTML = alerts.map(a => `
        <div class="alert alert-${a.type}">
          <div class="alert-icon">!</div>
          <div><p class="alert-title">${escapeHtml(a.title)}</p><p class="alert-text">${escapeHtml(a.text)}</p></div>
        </div>
      `).join('');
    }

    if ($('openTripsTable')) {
      $('openTripsTable').innerHTML = openTrips.length
        ? openTrips.map(t => `
            <tr>
              <td class="td-nowrap">${fmtDateTimeBR(t.dataSaida, t.horaSaida)}</td>
              <td>${escapeHtml(getTripDriverName(t))}</td>
              <td>${escapeHtml(t.destino || '—')}</td>
              <td class="td-nowrap">${fmtKmUnit(t.kmInicial)}</td>
              <td><button class="btn btn-ghost btn-xs" data-goto="nova-saida">Encerrar na saída</button></td>
            </tr>
          `).join('')
        : '<tr><td colspan="5" class="empty-row">Nenhuma saída em aberto.</td></tr>';
    }

    if ($('maintenancePreview')) {
      $('maintenancePreview').innerHTML = [oil, review].map(item => `
        <div class="maint-item">
          <div>
            <p class="maint-name">${escapeHtml(item.name)}</p>
            <p class="maint-detail">
              ${item.nextKm ? 'Próx. KM: <strong>' + fmtKmUnit(item.nextKm) + '</strong>' : 'Próx. KM: —'}
              ${item.nextDate ? ' · Próx. data: <strong>' + fmtDateBR(item.nextDate) + '</strong>' : ''}
              ${item.reason ? '<br><span class="td-muted">' + escapeHtml(item.reason) + '</span>' : ''}
            </p>
          </div>
          <div><span class="badge ${item.level === 'due' ? 'badge-danger' : item.level === 'warn' ? 'badge-warn' : item.level === 'ok' ? 'badge-closed' : 'badge-neutral'}">${item.level === 'due' ? 'Vencida' : item.level === 'warn' ? 'Próxima' : item.level === 'ok' ? 'Em dia' : 'Não configurada'}</span></div>
        </div>
      `).join('');
    }

    if ($('recentTripsTable')) {
      const recent = [...db.trips].sort((a, b) => (parseDateTime(b.dataSaida, b.horaSaida)?.getTime() || 0) - (parseDateTime(a.dataSaida, a.horaSaida)?.getTime() || 0)).slice(0, 8);
      $('recentTripsTable').innerHTML = recent.length
        ? recent.map(t => {
          const total = calcTripTotal(t);
          return `
              <tr>
                <td class="td-nowrap">${fmtDateTimeBR(t.dataSaida, t.horaSaida)}</td>
                <td>${escapeHtml(getTripDriverName(t))}</td>
                <td>${escapeHtml(t.destino || '—')}</td>
                <td class="td-nowrap">${fmtKmUnit(t.kmInicial)}</td>
                <td class="td-nowrap">${total !== null ? fmtKmUnit(total) : '—'}</td>
                <td><span class="badge ${t.status === 'Aberta' ? 'badge-open' : 'badge-closed'}">${escapeHtml(t.status)}</span></td>
              </tr>
            `;
        }).join('')
        : '<tr><td colspan="6" class="empty-row">Nenhum registro ainda.</td></tr>';
    }
  }

  // -------------------- Fluxo Unificado: Nova Saída --------------------
  function prepareNovaSaidaForm() {
    const kmAtual = getCurrentKm();
    const prev = getLatestOpenTrip();

    setValueSafe('saidaKmInicial', kmAtual);
    if ($('saidaData') && !$('saidaData').value) $('saidaData').value = todayISO();
    if ($('saidaHora')) $('saidaHora').value = sanitizeTimeHM($('saidaHora').value || nowTimeHM());
    if ($('saidaOrigem') && !$('saidaOrigem').value && db.config.baseAddress) $('saidaOrigem').value = db.config.baseAddress;

    if ($('saidaContextoAnterior')) {
      $('saidaContextoAnterior').innerHTML = prev
        ? `<div class="trip-summary-grid">
            <div><span class="summary-label">Saída anterior aberta</span><span class="summary-value">${escapeHtml(getTripDriverName(prev))}</span></div>
            <div><span class="summary-label">Início</span><span class="summary-value">${fmtDateTimeBR(prev.dataSaida, prev.horaSaida)}</span></div>
            <div><span class="summary-label">Destino</span><span class="summary-value">${escapeHtml(prev.destino || '—')}</span></div>
            <div><span class="summary-label">KM inicial</span><span class="summary-value">${fmtKmUnit(prev.kmInicial)}</span></div>
          </div>`
        : '<p class="muted">Nenhuma saída em aberto no momento. O KM informado iniciará a nova saída.</p>';
    }
  }

  function readSaidaChecklist() {
    const checked = $$('input[name="checklistItem"]:checked').map(el => el.value);
    const semAvarias = !!$('checklistSemAvarias')?.checked;
    const avarias = ($('checklistAvarias')?.value || '').trim();
    if (!checked.length) {
      return { ok: false, error: 'Confira o checklist do veículo antes da saída (marque os itens verificados).' };
    }
    if (semAvarias && avarias) {
      return { ok: false, error: 'Se há avarias/inconformidades, desmarque a declaração de "sem avarias".' };
    }
    if (!semAvarias && !avarias) {
      return { ok: false, error: 'Declare que não identificou avarias ou descreva as avarias/inconformidades encontradas.' };
    }
    return { ok: true, itens: checked.join(' | '), semAvarias, avarias };
  }

  function clearSaidaChecklist() {
    $$('input[name="checklistItem"]').forEach(el => { el.checked = false; });
    if ($('checklistSemAvarias')) $('checklistSemAvarias').checked = false;
    if ($('checklistAvarias')) $('checklistAvarias').value = '';
  }

  async function applyNovoKm(rawValue) {
    const field = $('novoKm') || $('saidaKmAtualNovo');
    const raw = String(rawValue !== undefined ? rawValue : (field ? field.value : '')).trim();
    if (!raw) return false;

    const kmNovo = parseKmValue(raw);
    const kmAtual = getCurrentKm();
    if (kmNovo === null || kmNovo <= kmAtual) {
      showKmError(`O Novo KM deve ser maior que ${fmtKmUnit(kmAtual)}.`);
      return false;
    }
    clearKmError();

    const nowIso = new Date().toISOString();
    const prevOpen = getLatestOpenTrip();
    let closedTrip = null;
    if (prevOpen) {
      const kmIniAnt = toNumber(prevOpen.kmInicial);
      const kmPercorrido = Math.max(0, kmNovo - kmIniAnt);
      closedTrip = {
        ...prevOpen,
        status: 'Fechada',
        dataRetorno: $('saidaData').value || todayISO(),
        horaRetorno: sanitizeTimeHM($('saidaHora').value),
        kmFinal: kmNovo,
        kmPercorrido,
        distanciaTotalKm: kmPercorrido + toNumber(prevOpen.kmAdicional),
        atualizadoEm: nowIso
      };
    }

    setAndPersist((state) => {
      if (closedTrip) {
        const idx = state.trips.findIndex(t => t.id === closedTrip.id);
        if (idx >= 0) state.trips[idx] = closedTrip;
      }
      state.config.kmAtual = kmNovo;
    });
    if (field) field.value = '';

    if (sheetsEnabled()) {
      try {
        let skipped = false;
        if (closedTrip) {
          const r1 = await syncToSheets('update', 'Saidas', closedTrip);
          skipped = skipped || (r1 && r1.skipped);
        }
        const r2 = await syncToSheets('upsertConfig', 'Config', { ...db.config, atualizadoEm: nowIso });
        skipped = skipped || (r2 && r2.skipped);
        if (skipped) setSyncStatus(describeMode(), false);
        else setSyncStatus('Sincronizado com Google Sheets em ' + new Date().toLocaleTimeString('pt-BR'), false);
      } catch (err) {
        setSyncStatus('Falha ao sincronizar: ' + err.message, true);
        toast('Salvo localmente; falha ao sincronizar com o Sheets.', 'warn');
      }
    }
    toast(closedTrip
      ? `KM base atualizado para ${fmtKmUnit(kmNovo)} e saída anterior encerrada.`
      : `KM base atualizado para ${fmtKmUnit(kmNovo)}.`, 'success');
    return true;
  }

  async function onSubmitNovaSaida(e) {
    e.preventDefault();
    clearKmError();

    const motoristaNome = $('saidaMotorista').value.trim();
    const driverMatch = db.drivers.find(d =>
      normalizeStr(d.nome) === normalizeStr(motoristaNome) && d.ativo !== false
    );
    if (!motoristaNome || !driverMatch) {
      toast('Selecione um motorista cadastrado. Se não estiver na lista, cadastre antes de prosseguir.', 'warn');
      openDriverModal(motoristaNome);
      return;
    }

    const destino = $('saidaDestino').value.trim();
    if (!destino) return toast('Informe o destino.', 'warn');

    const kmField = $('novoKm') || $('saidaKmAtualNovo');
    if (String(kmField?.value || '').trim()) {
      const applied = await applyNovoKm();
      if (!applied) return;
    }

    if (getLatestOpenTrip()) {
      toast('Já existe uma saída em aberto. Informe o Novo KM (KM final/chegada) para encerrá-la antes de abrir outra.', 'warn');
      kmField?.focus();
      return;
    }

    const checklist = readSaidaChecklist();
    if (!checklist.ok) return toast(checklist.error, 'warn');

    const dataSaida = $('saidaData').value || todayISO();
    const horaSaida = sanitizeTimeHM($('saidaHora').value);
    const origem = $('saidaOrigem').value.trim();
    const finalidade = $('saidaFinalidade').value;
    const distanciaPrevistaKm = toNumber($('saidaDistancia').value);
    const observacoesSaida = $('saidaObs').value.trim();
    const nowIso = new Date().toISOString();

    const newTrip = {
      id: uid('trip'),
      status: 'Aberta',
      motoristaId: driverMatch.id,
      motoristaNome: driverMatch.nome,
      dataSaida,
      horaSaida,
      kmInicial: getCurrentKm(),
      origem,
      destino,
      finalidade,
      distanciaPrevistaKm,
      observacoesSaida,
      dataRetorno: '',
      horaRetorno: '',
      kmFinal: '',
      kmPercorrido: '',
      kmAdicional: 0,
      distanciaTotalKm: '',
      houveAlteracaoTrajeto: false,
      pontosAdicionais: '',
      distanciaRecalculadaKm: '',
      descricaoAlteracao: '',
      observacoesRetorno: '',
      checklistItens: checklist.itens,
      checklistSemAvarias: checklist.semAvarias,
      checklistAvarias: checklist.avarias,
      criadoEm: nowIso,
      atualizadoEm: nowIso
    };

    setAndPersist((state) => { state.trips.push(newTrip); });

    if (sheetsEnabled()) {
      try {
        const r = await syncToSheets('append', 'Saidas', newTrip);
        if (r && r.skipped) setSyncStatus(describeMode(), false);
        else setSyncStatus('Sincronizado com Google Sheets em ' + new Date().toLocaleTimeString('pt-BR'), false);
        toast('Saída registrada e sincronizada com o Google Sheets!', 'success');
      } catch (err) {
        setSyncStatus('Falha ao sincronizar: ' + err.message, true);
        toast('Salvo localmente; falha ao sincronizar com o Sheets.', 'warn');
      }
    } else {
      toast('Nova saída registrada.', 'success');
    }

    $('formNovaSaida').reset();
    clearSaidaChecklist();
    prepareNovaSaidaForm();
  }

  // -------------------- Hist?rico / CSV --------------------
  function renderHistorico() {
    const mot = $('filtroMotorista')?.value || '';
    const status = $('filtroStatus')?.value || '';
    const de = $('filtroDe')?.value || '';
    const ate = $('filtroAte')?.value || '';
    const busca = normalizeStr($('filtroBusca')?.value || '');

    const rows = [...db.trips]
      .filter(t => {
        if (mot && getTripDriverName(t) !== mot) return false;
        if (status && t.status !== status) return false;
        if (de && (t.dataSaida || '') < de) return false;
        if (ate && (t.dataSaida || '') > ate) return false;
        if (busca) {
          const hay = normalizeStr([getTripDriverName(t), t.destino, t.origem, t.finalidade, t.observacoesSaida, t.observacoesRetorno].join(' '));
          if (!hay.includes(busca)) return false;
        }
        return true;
      })
      .sort((a, b) => (parseDateTime(b.dataSaida, b.horaSaida)?.getTime() || 0) - (parseDateTime(a.dataSaida, a.horaSaida)?.getTime() || 0));

    if ($('historicoTable')) {
      $('historicoTable').innerHTML = rows.length
        ? rows.map(t => {
          const total = calcTripTotal(t);
          return `
              <tr>
                <td class="td-nowrap">${fmtDateTimeBR(t.dataSaida, t.horaSaida)}</td>
                <td class="td-nowrap">${t.dataRetorno ? fmtDateTimeBR(t.dataRetorno, t.horaRetorno) : '—'}</td>
                <td>${escapeHtml(getTripDriverName(t))}</td>
                <td><div>${escapeHtml(t.destino || '—')}</div><div class="td-muted" style="font-size:12px;">${escapeHtml(t.finalidade || '')}</div></td>
                <td class="td-nowrap">${fmtKmUnit(t.kmInicial)}</td>
                <td class="td-nowrap">${hasVal(t.kmFinal) ? fmtKmUnit(t.kmFinal) : '—'}</td>
                <td class="td-nowrap">${total !== null ? fmtKmUnit(total) : '—'}</td>
                <td><span class="badge ${t.status === 'Aberta' ? 'badge-open' : 'badge-closed'}">${escapeHtml(t.status)}</span></td>
                <td><button class="btn btn-icon" data-del-trip="${escapeHtml(t.id)}">Excluir</button></td>
              </tr>
            `;
        }).join('')
        : '<tr><td colspan="9" class="empty-row">Nenhum registro encontrado.</td></tr>';
    }
  }

  function exportCsv() {
    const headers = ['id', 'status', 'motoristaNome', 'dataSaida', 'horaSaida', 'kmInicial', 'origem', 'destino', 'finalidade', 'dataRetorno', 'horaRetorno', 'kmFinal', 'distanciaTotalKm'];
    const lines = [headers.join(';')];
    db.trips.forEach(t => {
      lines.push(headers.map(h => `"${String(t[h] ?? '').replace(/"/g, '""')}"`).join(';'));
    });
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `historico-veiculo-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // -------------------- Motoristas --------------------
  function renderMotoristas() {
    const tbody = $('motoristasTable');
    if (!tbody) return;
    if (!db.drivers.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Nenhum motorista cadastrado.</td></tr>';
      return;
    }
    const sorted = [...db.drivers].sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
    tbody.innerHTML = sorted.map(d => `
      <tr>
        <td><div style="font-weight:700;">${escapeHtml(d.nome)}</div><div class="td-muted" style="font-size:12px;">${escapeHtml(d.telefone || '')}</div></td>
        <td>${escapeHtml(d.cpf || '—')}</td>
        <td>${escapeHtml(d.cnh || '—')}${d.categoria ? ' <span class="td-muted">(' + escapeHtml(d.categoria) + ')</span>' : ''}</td>
        <td>${escapeHtml(d.setor || '—')}</td>
        <td>${d.ativo === false ? '<span class="badge badge-neutral">Inativo</span>' : '<span class="badge badge-closed">Ativo</span>'}</td>
        <td class="td-nowrap">
          <button class="btn btn-icon" data-edit-driver="${escapeHtml(d.id)}">Editar</button>
          <button class="btn btn-icon" data-del-driver="${escapeHtml(d.id)}">Excluir</button>
        </td>
      </tr>
    `).join('');
  }

  function fillDriverSelects() {
    const activeNames = [...new Set(
      db.drivers.filter(d => d.ativo !== false).map(d => String(d.nome || '').trim()).filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    const saidaSelect = $('saidaMotorista');
    if (saidaSelect) {
      const prev = saidaSelect.value;
      saidaSelect.innerHTML = '<option value="">Selecione o motorista cadastrado</option>' +
        activeNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
      if (activeNames.includes(prev)) saidaSelect.value = prev;
    }

    const multaSelect = $('multaMotorista');
    if (multaSelect) {
      const prev = multaSelect.value;
      const allNames = [...new Set(db.drivers.map(d => String(d.nome || '').trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
      multaSelect.innerHTML = '<option value="">Selecione o motorista</option>' +
        allNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
      if (allNames.includes(prev)) multaSelect.value = prev;
    }

    const filterNames = [...new Set([
      ...db.drivers.map(d => String(d.nome || '').trim()),
      ...db.trips.map(t => String(t.motoristaNome || '').trim()),
      ...db.fines.map(f => String(f.motoristaNome || '').trim())
    ].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    if ($('filtroMotorista')) {
      const prev = $('filtroMotorista').value;
      $('filtroMotorista').innerHTML = '<option value="">Todos</option>' + filterNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
      $('filtroMotorista').value = prev;
    }
  }

  // -------------------- Manutenção --------------------
  function renderManutencaoTable() {
    const tbody = $('manutencaoTable');
    if (!tbody) return;
    const rows = [...db.maintenances].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
    tbody.innerHTML = rows.length
      ? rows.map(m => `
          <tr>
            <td class="td-nowrap">${fmtDateBR(m.data)}</td>
            <td>${escapeHtml(m.tipo)}</td>
            <td class="td-nowrap">${fmtKmUnit(m.km)}</td>
            <td class="td-nowrap">${fmtMoney(m.custo)}</td>
            <td>${escapeHtml(m.oficina || '—')}</td>
            <td>${escapeHtml(m.observacoes || '—')}</td>
            <td><button class="btn btn-icon" data-del-maint="${escapeHtml(m.id)}">Excluir</button></td>
          </tr>
        `).join('')
      : '<tr><td colspan="7" class="empty-row">Nenhuma manutenção registrada.</td></tr>';
  }

  // -------------------- Multas --------------------
  function refreshMultaSugestao() {
    const box = $('multaSugestao');
    if (!box) return;
    const data = $('multaData')?.value;
    const hora = $('multaHora')?.value || '12:00';
    const target = parseDateTime(data, hora);
    if (!target) {
      box.className = 'suggestion-box';
      box.textContent = 'Informe data e hora para buscar o motorista do período.';
      return;
    }
    const match = db.trips.find(t => {
      const start = parseDateTime(t.dataSaida, t.horaSaida);
      const end = t.dataRetorno ? parseDateTime(t.dataRetorno, t.horaRetorno) : new Date();
      return start && end && target.getTime() >= start.getTime() && target.getTime() <= end.getTime();
    });
    if (match) {
      box.className = 'suggestion-box found';
      box.innerHTML = `Sugestão: <strong>${escapeHtml(getTripDriverName(match))}</strong> (${fmtDateTimeBR(match.dataSaida, match.horaSaida)}). <div class="suggestion-action"><button type="button" class="link-btn" id="btnAplicarSugestaoMulta">Usar este motorista</button></div>`;
      $('btnAplicarSugestaoMulta').onclick = () => {
        if ($('multaMotorista')) $('multaMotorista').value = getTripDriverName(match);
      };
    } else {
      box.className = 'suggestion-box';
      box.textContent = 'Nenhuma viagem encontrada para essa data/hora.';
    }
  }

  function renderMultas() {
    const tbody = $('multasTable');
    if (!tbody) return;
    const rows = [...db.fines].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
    tbody.innerHTML = rows.length
      ? rows.map(f => `
          <tr>
            <td class="td-nowrap">${fmtDateTimeBR(f.data, f.hora)}</td>
            <td>${escapeHtml(f.descricao || f.local || '—')}</td>
            <td>${escapeHtml(f.motoristaNome || '—')}</td>
            <td class="td-nowrap">${fmtMoney(f.valor)}</td>
            <td><span class="badge badge-warn">${escapeHtml(f.situacao || 'Pendente')}</span></td>
            <td><button class="btn btn-icon" data-del-fine="${escapeHtml(f.id)}">Excluir</button></td>
          </tr>
        `).join('')
      : '<tr><td colspan="6" class="empty-row">Nenhuma multa registrada.</td></tr>';
  }

  // -------------------- Configurações / QR / Backup --------------------
  function renderConfig() {
    const cfg = db.config;
    setValueSafe('cfgEmpresa', cfg.empresa || '');
    setValueSafe('cfgVeiculo', cfg.veiculo || '');
    setValueSafe('cfgPlaca', cfg.placa || '');
    setValueSafe('cfgModo', cfg.modo || 'auto');
    setValueSafe('cfgBaseAddress', cfg.baseAddress || '');
    setValueSafe('cfgSheetsUrl', cfg.sheetsUrl || '');

    setValueSafe('cfgKmAtual', cfg.kmAtual || 0);
    setValueSafe('cfgKmUltimaTrocaOleo', cfg.kmUltimaTrocaOleo || 0);
    setValueSafe('cfgIntervaloOleoKm', cfg.intervaloOleoKm || 10000);
    setValueSafe('cfgDataUltimaTrocaOleo', cfg.dataUltimaTrocaOleo || '');
    setValueSafe('cfgIntervaloOleoMeses', cfg.intervaloOleoMeses || 6);
    setValueSafe('cfgKmUltimaRevisao', cfg.kmUltimaRevisao || 0);
    setValueSafe('cfgIntervaloRevisaoKm', cfg.intervaloRevisaoKm || 10000);
    setValueSafe('cfgDataUltimaRevisao', cfg.dataUltimaRevisao || '');
    setValueSafe('cfgIntervaloRevisaoMeses', cfg.intervaloRevisaoMeses || 12);
    setValueSafe('cfgAlertaAntecedenciaKm', cfg.alertaAntecedenciaKm || 0);
    setValueSafe('cfgAlertaAntecedenciaDias', cfg.alertaAntecedenciaDias || 0);

    const url = location.href.split('#')[0] + '#/nova-saida';
    setValueSafe('qrUrlInput', url);
    if ($('qrImage')) {
      $('qrImage').src = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=' + encodeURIComponent(url);
    }
  }

  // -------------------- Distância (OSRM / Nominatim) --------------------
  async function geocode(q) {
    const res = await fetchWithTimeout(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!Array.isArray(data) || !data.length) throw new Error('Endereço não encontrado: ' + q);
    return { lat: data[0].lat, lon: data[0].lon };
  }

  async function calcularDistancia() {
    const origem = ($('saidaOrigem')?.value || db.config.baseAddress || '').trim();
    const destino = $('saidaDestino')?.value.trim();
    if (!origem || !destino) return toast('Informe origem e destino para calcular.', 'warn');
    try {
      if ($('distanciaHint')) $('distanciaHint').textContent = 'Calculando rota...';
      const [a, b] = await Promise.all([geocode(origem), geocode(destino)]);
      const res = await fetchWithTimeout(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`);
      const data = await res.json();
      const meters = data?.routes?.[0]?.distance;
      if (!meters) throw new Error('Rota indisponível.');
      const km = Number((meters / 1000).toFixed(1));
      setValueSafe('saidaDistancia', km);
      if ($('distanciaHint')) $('distanciaHint').textContent = `Distância estimada: ${fmtKmUnit(km)}.`;
    } catch (err) {
      if ($('distanciaHint')) $('distanciaHint').textContent = 'Não foi possível calcular automaticamente.';
      toast(err.message, 'warn');
    }
  }

  // -------------------- Eventos --------------------
  function openDriverModal(prefillName = '') {
    const modal = $('driverModal');
    if (!modal) { goToPage('motoristas'); return; }
    if ($('formMotoristaRapido')) $('formMotoristaRapido').reset();
    setValueSafe('quickMotoristaNome', String(prefillName || '').trim());
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    setTimeout(() => $('quickMotoristaNome')?.focus(), 50);
  }

  function closeDriverModal() {
    const modal = $('driverModal');
    if (!modal) return;
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden', 'true');
  }

  async function saveDriverRecord(record, existing) {
    setAndPersist((state) => {
      const idx = state.drivers.findIndex(d => d.id === record.id);
      if (idx >= 0) state.drivers[idx] = record; else state.drivers.push(record);
    });
    if (sheetsEnabled()) {
      try {
        const r = await syncToSheets(existing ? 'update' : 'append', 'Motoristas', record);
        if (r && r.skipped) setSyncStatus(describeMode(), false);
        else setSyncStatus('Sincronizado com Google Sheets.', false);
      } catch (err) {
        console.warn(err);
        setSyncStatus('Salvo localmente. Falha ao sincronizar: ' + err.message, true);
        toast('Motorista salvo localmente, mas não sincronizou: ' + err.message, 'warn');
      }
    }
    return true;
  }

  function bindEvents() {
    $('nav')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (btn) goToPage(btn.dataset.page);
    });

    document.addEventListener('click', (e) => {
      const goto = e.target.closest('[data-goto]');
      if (goto) goToPage(goto.dataset.goto);
    });

    $('menuToggle')?.addEventListener('click', () => {
      $('sidebar')?.classList.contains('open') ? closeSidebar() : openSidebar();
    });
    $('sidebarOverlay')?.addEventListener('click', closeSidebar);
    $('quickExitBtn')?.addEventListener('click', () => goToPage('nova-saida'));
    $('btnAgoraSaida')?.addEventListener('click', () => setValueSafe('saidaHora', nowTimeHM()));
    $('btnCalcularDistancia')?.addEventListener('click', calcularDistancia);
    $('btnLimparSaida')?.addEventListener('click', () => {
      $('formNovaSaida')?.reset();
      clearKmError();
      prepareNovaSaidaForm();
    });
    $('novoKm')?.addEventListener('input', clearKmError);
    $('saidaKmAtualNovo')?.addEventListener('input', clearKmError);
    $('btnAtualizarKm')?.addEventListener('click', async () => {
      const raw = ($('novoKm') || $('saidaKmAtualNovo'))?.value || '';
      if (!String(raw).trim()) return toast('Informe o Novo KM para atualizar a base.', 'warn');
      await applyNovoKm();
    });
    $('novoKm')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('btnAtualizarKm')?.click();
      }
    });
    $('formNovaSaida')?.addEventListener('submit', onSubmitNovaSaida);

    $('btnNovoMotoristaRapido')?.addEventListener('click', () => openDriverModal(''));
    $('btnCloseDriverModal')?.addEventListener('click', closeDriverModal);
    $('btnCancelDriverModal')?.addEventListener('click', closeDriverModal);
    $('driverModal')?.addEventListener('click', (e) => { if (e.target.id === 'driverModal') closeDriverModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDriverModal(); });
    $('quickMotoristaCpf')?.addEventListener('input', (e) => {
      e.target.value = formatCpf(e.target.value);
    });
    $('motoristaCpf')?.addEventListener('input', (e) => {
      e.target.value = formatCpf(e.target.value);
    });
    $('formMotoristaRapido')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = $('quickMotoristaNome').value.trim();
      const cpf = $('quickMotoristaCpf').value.trim();
      if (!nome) return toast('Informe o nome completo do motorista.', 'warn');
      if (!isValidCpf(cpf)) return toast('Informe um CPF válido (11 dígitos).', 'warn');
      const duplicate = db.drivers.find(d =>
        normalizeStr(d.nome) === normalizeStr(nome) || onlyDigits(d.cpf) === onlyDigits(cpf)
      );
      if (duplicate) {
        toast('Motorista ou CPF já cadastrado: ' + duplicate.nome + '. Selecione-o na lista.', 'warn');
        setValueSafe('saidaMotorista', duplicate.nome);
        closeDriverModal();
        return;
      }
      const nowIso = new Date().toISOString();
      const record = {
        id: uid('drv'),
        nome,
        cpf: formatCpf(cpf),
        cnh: '',
        categoria: '',
        validadeCnh: '',
        telefone: $('quickMotoristaTelefone').value.trim(),
        setor: $('quickMotoristaSetor').value.trim(),
        ativo: true,
        criadoEm: nowIso,
        atualizadoEm: nowIso
      };
      await saveDriverRecord(record, false);
      closeDriverModal();
      setValueSafe('saidaMotorista', record.nome);
      toast('Motorista cadastrado e selecionado. Prossiga com os demais dados.', 'success');
    });

    ['filtroMotorista', 'filtroStatus', 'filtroDe', 'filtroAte', 'filtroBusca'].forEach(id => {
      $(id)?.addEventListener('input', renderHistorico);
      $(id)?.addEventListener('change', renderHistorico);
    });
    $('btnExportCsv')?.addEventListener('click', exportCsv);

    $('formMotorista')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = $('motoristaNome').value.trim();
      const cpf = $('motoristaCpf').value.trim();
      if (!nome) return toast('Informe o nome do motorista.', 'warn');
      if (!isValidCpf(cpf)) return toast('Informe um CPF válido (11 dígitos).', 'warn');
      const nowIso = new Date().toISOString();
      const id = $('motoristaId').value || uid('drv');
      const existing = db.drivers.find(d => d.id === id);
      const duplicate = db.drivers.find(d =>
        d.id !== id && (normalizeStr(d.nome) === normalizeStr(nome) || onlyDigits(d.cpf) === onlyDigits(cpf))
      );
      if (duplicate) return toast('Já existe motorista com este nome ou CPF: ' + duplicate.nome + '.', 'warn');
      const record = {
        id,
        nome,
        cpf: formatCpf(cpf),
        cnh: $('motoristaCnh').value.trim(),
        categoria: $('motoristaCategoria').value.trim(),
        validadeCnh: $('motoristaValidade').value,
        telefone: $('motoristaTelefone').value.trim(),
        setor: $('motoristaSetor').value.trim(),
        ativo: $('motoristaAtivo').value === 'true',
        criadoEm: existing?.criadoEm || nowIso,
        atualizadoEm: nowIso
      };
      await saveDriverRecord(record, !!existing);
      $('formMotorista').reset();
      $('motoristaId').value = '';
      toast('Motorista salvo.', 'success');
    });
    $('btnLimparMotorista')?.addEventListener('click', () => {
      $('formMotorista')?.reset();
      setValueSafe('motoristaId', '');
    });

    $('motoristasTable')?.addEventListener('click', async (e) => {
      const editId = e.target.dataset.editDriver;
      const delId = e.target.dataset.delDriver;
      if (editId) {
        const d = db.drivers.find(x => x.id === editId);
        if (!d) return;
        setValueSafe('motoristaId', d.id);
        setValueSafe('motoristaNome', d.nome);
        setValueSafe('motoristaCpf', d.cpf || '');
        setValueSafe('motoristaCnh', d.cnh || '');
        setValueSafe('motoristaCategoria', d.categoria || '');
        setValueSafe('motoristaValidade', d.validadeCnh || '');
        setValueSafe('motoristaTelefone', d.telefone || '');
        setValueSafe('motoristaSetor', d.setor || '');
        setValueSafe('motoristaAtivo', String(d.ativo !== false));
      }
      if (delId && confirmAction('Excluir este motorista?')) {
        setAndPersist((state) => { state.drivers = state.drivers.filter(x => x.id !== delId); });
        if (sheetsEnabled()) { try { await syncDeleteToSheets('Motoristas', delId); } catch { } }
        toast('Motorista excluído.', 'info');
      }
    });

    $('historicoTable')?.addEventListener('click', async (e) => {
      const delId = e.target.dataset.delTrip;
      if (delId && confirmAction('Excluir este registro do histórico?')) {
        setAndPersist((state) => { state.trips = state.trips.filter(x => x.id !== delId); });
        if (sheetsEnabled()) { try { await syncDeleteToSheets('Saidas', delId); } catch { } }
        toast('Registro excluído.', 'info');
      }
    });

    $('formConfigManutencao')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nowIso = new Date().toISOString();
      setAndPersist((state) => {
        state.config = {
          ...state.config,
          kmAtual: toNumber($('cfgKmAtual').value),
          kmUltimaTrocaOleo: toNumber($('cfgKmUltimaTrocaOleo').value),
          intervaloOleoKm: toNumber($('cfgIntervaloOleoKm').value),
          dataUltimaTrocaOleo: $('cfgDataUltimaTrocaOleo').value,
          intervaloOleoMeses: toNumber($('cfgIntervaloOleoMeses').value),
          kmUltimaRevisao: toNumber($('cfgKmUltimaRevisao').value),
          intervaloRevisaoKm: toNumber($('cfgIntervaloRevisaoKm').value),
          dataUltimaRevisao: $('cfgDataUltimaRevisao').value,
          intervaloRevisaoMeses: toNumber($('cfgIntervaloRevisaoMeses').value),
          alertaAntecedenciaKm: toNumber($('cfgAlertaAntecedenciaKm').value),
          alertaAntecedenciaDias: toNumber($('cfgAlertaAntecedenciaDias').value),
          atualizadoEm: nowIso
        };
      });
      if (sheetsEnabled()) { try { await syncToSheets('upsertConfig', 'Config', db.config); } catch { } }
      toast('Alertas de manutenção salvos.', 'success');
    });

    $('formManutencao')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const tipo = $('manutencaoTipo').value;
      const data = $('manutencaoData').value || todayISO();
      const km = toNumber($('manutencaoKm').value);
      const nowIso = new Date().toISOString();
      const record = {
        id: uid('mnt'),
        tipo,
        data,
        km,
        custo: toNumber($('manutencaoCusto').value),
        oficina: $('manutencaoOficina').value.trim(),
        observacoes: $('manutencaoObs').value.trim(),
        criadoEm: nowIso,
        atualizadoEm: nowIso
      };
      setAndPersist((state) => {
        state.maintenances.push(record);
        if (tipo === 'Troca de óleo') {
          state.config.kmUltimaTrocaOleo = km;
          state.config.dataUltimaTrocaOleo = data;
        }
        if (tipo === 'Revisão simples' || tipo === 'Revisão geral') {
          state.config.kmUltimaRevisao = km;
          state.config.dataUltimaRevisao = data;
        }
      });
      if (sheetsEnabled()) {
        try {
          await syncToSheets('append', 'Manutencoes', record);
          await syncToSheets('upsertConfig', 'Config', db.config);
        } catch { }
      }
      $('formManutencao').reset();
      toast('Manutenção registrada.', 'success');
    });

    $('manutencaoTable')?.addEventListener('click', async (e) => {
      const delId = e.target.dataset.delMaint;
      if (delId && confirmAction('Excluir esta manutenção?')) {
        setAndPersist((state) => { state.maintenances = state.maintenances.filter(x => x.id !== delId); });
        if (sheetsEnabled()) { try { await syncDeleteToSheets('Manutencoes', delId); } catch { } }
      }
    });

    ['multaData', 'multaHora'].forEach(id => $(id)?.addEventListener('change', refreshMultaSugestao));
    $('formMulta')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nowIso = new Date().toISOString();
      const record = {
        id: $('multaId').value || uid('fine'),
        data: $('multaData').value || todayISO(),
        hora: $('multaHora').value || '',
        local: $('multaLocal').value.trim(),
        valor: toNumber($('multaValor').value),
        pontos: toNumber($('multaPontos').value),
        descricao: $('multaDescricao').value.trim(),
        motoristaId: (db.drivers.find(d => normalizeStr(d.nome) === normalizeStr($('multaMotorista').value)) || {}).id || '',
        motoristaNome: $('multaMotorista').value.trim(),
        situacao: $('multaSituacao').value,
        observacoes: $('multaObs').value.trim(),
        criadoEm: nowIso,
        atualizadoEm: nowIso
      };
      setAndPersist((state) => {
        const idx = state.fines.findIndex(f => f.id === record.id);
        if (idx >= 0) state.fines[idx] = record; else state.fines.push(record);
      });
      if (sheetsEnabled()) { try { await syncToSheets('append', 'Multas', record); } catch { } }
      $('formMulta').reset();
      setValueSafe('multaId', '');
      toast('Multa salva.', 'success');
    });

    $('multasTable')?.addEventListener('click', async (e) => {
      const delId = e.target.dataset.delFine;
      if (delId && confirmAction('Excluir esta multa?')) {
        setAndPersist((state) => { state.fines = state.fines.filter(x => x.id !== delId); });
        if (sheetsEnabled()) { try { await syncDeleteToSheets('Multas', delId); } catch { } }
      }
    });

    $('formConfig')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nowIso = new Date().toISOString();
      setAndPersist((state) => {
        state.config = {
          ...state.config,
          empresa: $('cfgEmpresa').value.trim(),
          veiculo: $('cfgVeiculo').value.trim(),
          placa: $('cfgPlaca').value.trim(),
          modo: $('cfgModo').value,
          baseAddress: $('cfgBaseAddress').value.trim(),
          sheetsUrl: $('cfgSheetsUrl').value.trim(),
          atualizadoEm: nowIso
        };
      });
      startAutoSync();
      if (!sheetsEnabled()) {
        setSyncStatus(describeMode(), false);
        toast('Configura??es salvas.', 'success');
        return;
      }
      setSyncStatus('Salvando configura??es na planilha...', false);
      try {
        const r = await syncToSheets('upsertConfig', 'Config', db.config);
        if (r && r.skipped) setSyncStatus(describeMode(), false);
        else setSyncStatus('Sincronizado com Google Sheets.', false);
        toast('Configura??es salvas.', 'success');
      } catch (err) {
        console.warn(err);
        setSyncStatus('Salvo localmente. Falha ao sincronizar: ' + err.message, true);
        toast('Configura??o salva localmente, mas n?o sincronizou: ' + err.message, 'warn');
      }
    });

    ['btnTestConnection', 'btnTestSheets'].forEach(id => $(id)?.addEventListener('click', async () => {
      try {
        const res = await sheetsPing();
        setSyncStatus(res.message || 'Conectado!', false);
        toast('Conexão OK com o Google Sheets.', 'success');
      } catch (err) {
        setSyncStatus(err.message, true);
        toast(err.message, 'error');
      }
   }));

    ['btnSyncNow', 'btnPullSheets'].forEach(id => $(id)?.addEventListener('click', async () => {
      try {
        await pullFromSheetsAndApply();
        toast('Dados baixados da planilha.', 'success');
      } catch (err) {
        setSyncStatus(err.message, true);
        toast(err.message, 'error');
      }
   }));

    ['btnPushLocal', 'btnPushSheets'].forEach(id => $(id)?.addEventListener('click', async () => {
      try {
        await pushAllToSheets();
        setSyncStatus('Dados locais enviados em ' + new Date().toLocaleTimeString('pt-BR'), false);
        toast('Dados enviados para a planilha.', 'success');
      } catch (err) {
        setSyncStatus(err.message, true);
        toast(err.message, 'error');
      }
   }));

    $('btnCopyQr')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('qrUrlInput').value);
        toast('Link copiado.', 'success');
      } catch {
        toast('Copie manualmente o link.', 'info');
      }
    });

    $('btnExportJson')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-veiculo-${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    $('importJsonInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        db = migrateData({
          drivers: Array.isArray(parsed.drivers) ? parsed.drivers : [],
          trips: Array.isArray(parsed.trips) ? parsed.trips : [],
          maintenances: Array.isArray(parsed.maintenances) ? parsed.maintenances : [],
          fines: Array.isArray(parsed.fines) ? parsed.fines : [],
          config: { ...defaultConfig, ...(parsed.config || {}) }
        });
        saveLocal();
        refreshAll();
        toast('Backup importado.', 'success');
      } catch {
        toast('Arquivo JSON inválido.', 'error');
      }
      e.target.value = '';
    });

    ['btnClearLocal', 'btnResetLocal'].forEach(id => $(id)?.addEventListener('click', () => {
      if (!confirmAction('Apagar todos os dados locais deste navegador?')) return;
      localStorage.removeItem(STORAGE_KEY);
      setPendingPush(false);
      db = defaultData();
      refreshAll();
      toast('Dados locais apagados.', 'info');
   }));

    window.addEventListener('hashchange', handleHash);
  }

  // -------------------- Inicialização --------------------
  function startClock() {
    const tick = () => {
      const d = new Date();
      const el = $('liveClock');
      if (el) el.textContent = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    };
    tick();
    setInterval(tick, 15000);
  }

  async function runAutoSyncCycle() {
    if (!sheetsEnabled() || syncInFlight || document.hidden) return;
    syncInFlight = true;
    try {
      if (pendingPush) {
        await pushAllToSheets();
      }
      await pullFromSheetsAndApply({ silent: true, skipIfSame: true });
    } catch {
      // mantém operação offline silenciosa no ciclo automático
    } finally {
      syncInFlight = false;
    }
  }

  let autoSyncStarted = false;
  function startAutoSync() {
    if (autoSyncStarted) return;
    autoSyncStarted = true;
    setInterval(runAutoSyncCycle, AUTO_SYNC_MS);
    window.addEventListener('focus', () => runAutoSyncCycle());
    window.addEventListener('online', () => runAutoSyncCycle());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) runAutoSyncCycle();
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    bindEvents();
    startClock();
    saveLocal();
    refreshAll();
    handleHash();

    if (sheetsEnabled()) {
      setSyncStatus('Conectando ao Google Sheets...', false);
      try {
        await sheetsPing();
        const pulled = await pullFromSheetsAndApply({ silent: true });
        if (!pulled) {
          await syncToSheets('upsertConfig', 'Config', { ...db.config, atualizadoEm: new Date().toISOString() });
          setSyncStatus('Conectado e configurado automaticamente.', false);
        }
      } catch {
        setSyncStatus('Modo offline/local (Sheets indisponível no momento).', true);
      }
    }
    startAutoSync();
  });
})();
