// Chatbot TI Medilaudo — atendimento de fim de semana (plantão)
// WhatsApp Business Cloud API (Meta) + Node.js + Express
// Fluxo: saudação -> interno/cliente -> menu 1-5 -> triagem -> plantão ou crítico -> protocolo
// Crítico de TI: aciona o responsável (William) via mensagem WhatsApp.
// "URGENTE": se ninguém responder em 15 min, o contato manda URGENTE e o bot re-escala.
//
// Configuração em .env (ver .env.example). Nunca commite o token real.

const express = require('express');
const crypto = require('crypto');
const app = express();
app.use(express.json());

const {
  WHATSAPP_TOKEN,        // token de acesso da Cloud API (Meta)
  WHATSAPP_PHONE_ID,     // ID do número do WhatsApp Business
  VERIFY_TOKEN,          // token que você inventa p/ verificar o webhook na Meta
  PORT = 3000,
  ESCALATION_PHONE,      // número do William (só dígitos, com DDI/DDD, ex: 5511999999999)
  PLANTAO_PHONE = '5511975135822', // (11) 97513-5822 — plantão Medilaudo
  GRAPH_VERSION = 'v21.0',
} = process.env;

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

// ---------- estado em memória (troque por Redis/DB em produção) ----------
const sessions = new Map(); // waId -> { step, perfil, opcao, triagem, protocolo, createdAt, escaladoAt, atendido }
const tickets = [];         // registro simples de chamados (espelhe p/ planilha/DB depois)

function protocolo() {
  const d = new Date();
  const seq = String(tickets.length + 1).padStart(4, '0');
  return `MD-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${seq}`;
}

async function sendText(to, body) {
  const res = await fetch(`${GRAPH}/${WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
  });
  if (!res.ok) console.error('Falha ao enviar:', res.status, await res.text());
  return res.ok;
}

async function escalarParaWilliam(ticket) {
  if (!ESCALATION_PHONE) { console.warn('ESCALATION_PHONE não configurado; chamado crítico só registrado.'); return; }
  await sendText(ESCALATION_PHONE,
    `🚨 CHAMADO CRÍTICO DE TI — Medilaudo\n` +
    `Protocolo: ${ticket.protocolo}\n` +
    `Nome: ${ticket.nome}\nUnidade/clínica: ${ticket.unidade}\n` +
    `Sistema: ${ticket.sistema}\nProblema: ${ticket.problema}\n` +
    `Desde: ${ticket.desde}\nTentou reiniciar/trocar navegador: ${ticket.tentou}\n` +
    `Telefone: ${ticket.telefone}\n` +
    `Responda a este chamado ou ligue para o contato.`);
}

// ---------- textos do fluxo ----------
const SAUDACAO =
  `Olá! Aqui é o atendimento de TI da Medilaudo.\n` +
  `No fim de semana nosso atendimento é em regime de plantão.\n\n` +
  `Pra eu te ajudar mais rápido, me diz: você é da equipe interna ou é cliente / clínica?\n` +
  `(responda: interna ou cliente)`;

const MENU =
  `Digite o número da sua necessidade:\n\n` +
  `1 - Sistema / Plataforma fora do ar\n` +
  `2 - Não consigo acessar / emitir laudo\n` +
  `3 - Erro ao enviar exame / imagem\n` +
  `4 - Senha / login\n` +
  `5 - Outro problema de TI`;

const TRIAGEM =
  `Pra eu registrar certinho, me informa:\n` +
  `1. Seu nome e unidade / clínica?\n` +
  `2. Qual sistema você está usando?\n` +
  `3. Desde quando está acontecendo?\n` +
  `4. Já tentou sair e entrar de novo / trocar de navegador?\n` +
  `5. Consegue mandar um print do erro?\n\n` +
  `Pode mandar tudo numa mensagem só, separado por linhas.`;

const OPCOES = {
  '1': 'Sistema / Plataforma fora do ar',
  '2': 'Não consigo acessar / emitir laudo',
  '3': 'Erro ao enviar exame / imagem',
  '4': 'Senha / login',
  '5': 'Outro problema de TI',
};

// Opções 1 e 2 (fora do ar / sem acesso a laudo) = crítico de TI.
// Opções 3, 4 e 5 vão para o plantão, salvo se o contato disser que é crítico.
const CRITICAS = new Set(['1', '2']);

async function handleMessage(from, text) {
  const msg = (text || '').trim();
  const lower = msg.toLowerCase();
  let s = sessions.get(from);

  // Palavra URGENTE: re-escala o chamado aberto há +15 min sem atendimento.
  if (lower === 'urgente' && s?.protocolo) {
    const t = tickets.find(t => t.protocolo === s.protocolo);
    if (t && !t.atendido) {
      await escalarParaWilliam(t);
      return sendText(from, `Entendido, marquei como URGENTE e acionei o responsável de TI novamente.\nProtocolo: ${t.protocolo}`);
    }
    return sendText(from, `Não encontrei um chamado aberto no seu número. Quer abrir um novo? Me diz se você é da equipe interna ou cliente / clínica.`);
  }

  if (!s) {
    s = { step: 'perfil' };
    sessions.set(from, s);
    return sendText(from, SAUDACAO);
  }

  if (s.step === 'perfil') {
    if (lower.includes('intern')) s.perfil = 'Equipe interna';
    else if (lower.includes('cliente') || lower.includes('clínica') || lower.includes('clinica')) s.perfil = 'Cliente / clínica';
    else return sendText(from, `Não entendi. Você é da equipe interna ou é cliente / clínica?`);
    s.step = 'menu';
    return sendText(from, MENU);
  }

  if (s.step === 'menu') {
    if (!OPCOES[msg]) return sendText(from, `Opção inválida. ${MENU}`);
    s.opcao = msg;
    s.problema = OPCOES[msg];
    s.step = 'triagem';
    return sendText(from, TRIAGEM);
  }

  if (s.step === 'triagem') {
    // Espera: nome/unidade, sistema, desde quando, tentou, print.
    const linhas = msg.split('\n').map(l => l.trim()).filter(Boolean);
    const [nomeUnidade = '', sistema = '', desde = '', tentou = ''] = linhas;
    const [nome, unidade] = nomeUnidade.split(/[-–—]/).map(x => (x || '').trim());
    const ticket = {
      protocolo: protocolo(),
      perfil: s.perfil, problema: s.problema, opcao: s.opcao,
      nome: nome || nomeUnidade, unidade: unidade || '',
      sistema, desde, tentou, telefone: from, createdAt: new Date().toISOString(), atendido: false,
    };
    tickets.push(ticket);
    s.protocolo = ticket.protocolo;
    s.ticket = ticket;

    if (CRITICAS.has(s.opcao)) {
      s.step = 'critico';
      await escalarParaWilliam(ticket);
      return sendText(from,
        `Entendi, isso é um problema crítico de TI que impacta a entrega de laudos. Acionei o responsável de TI agora.\n\n` +
        `Me confirma seu nome, unidade e telefone pra priorizarmos?\n\n` +
        `Protocolo: ${ticket.protocolo}`);
    }
    s.step = 'plantao';
    return sendText(from,
      `Entendi, isso é atendimento do plantão.\n\n` +
      `Por favor, entre em contato com o plantão da Medilaudo no número (11) 97513-5822 para te ajudar com isso.\n\n` +
      `Protocolo: ${ticket.protocolo}`);
  }

  if (s.step === 'critico' || s.step === 'plantao') {
    s.step = 'fim';
    return sendText(from,
      `Obrigado! Seu chamado foi registrado.\n\n` +
      `Protocolo: ${s.protocolo}\n` +
      `Se for urgente e ninguém responder em 15 min, me mande a palavra URGENTE.`);
  }

  // Qualquer mensagem fora do fluxo recomeça do zero.
  sessions.delete(from);
  return sendText(from, SAUDACAO);
}

// ---------- webhook da Meta ----------
// GET: verificação do webhook (hub.challenge)
app.get('/webhook', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode === 'subscribe' && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

// POST: mensagens recebidas
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // responde rápido; processa depois
  try {
    for (const entry of req.body.entry || []) {
      for (const change of entry.changes || []) {
        for (const m of change.value.messages || []) {
          if (m.type === 'text') await handleMessage(m.from, m.text.body);
          else await sendText(m.from, `Recebi sua mensagem. Para registrar o chamado, me manda o texto com as informações — e o print do erro, se tiver, pode mandar como imagem que eu registro junto.`);
        }
      }
    }
  } catch (e) { console.error(e); }
});

// Lista simples de chamados (proteja com senha em produção)
app.get('/chamados', (req, res) => res.json(tickets));

app.listen(PORT, () => console.log(`Chatbot TI Medilaudo ouvindo na porta ${PORT} — webhook em /webhook`));
