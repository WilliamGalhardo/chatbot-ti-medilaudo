# Chatbot TI Medilaudo — plantão de fim de semana

Atende o WhatsApp Business da Medilaudo no fim de semana seguindo o fluxo
definido pelo William: saudação → interno/cliente → menu 1–5 → triagem →
plantão ou crítico de TI → protocolo. Chamado crítico aciona o William
(ESCALATION_PHONE) por WhatsApp. A palavra **URGENTE** re-escala o chamado.

## O que o bot faz

1. **Saudação** — pergunta se é equipe interna ou cliente/clínica.
2. **Menu** — 1 fora do ar, 2 sem acesso/emitir laudo, 3 erro ao enviar
   exame/imagem, 4 senha/login, 5 outro problema de TI.
3. **Triagem** — nome/unidade, sistema, desde quando, tentou sair/entrar
   ou trocar de navegador, print do erro.
4. **Plantão** — opções 3, 4 e 5: orienta ligar para o plantão
   **(11) 97513-5822** e entrega o protocolo.
5. **Crítico de TI** — opções 1 e 2: registra o chamado, manda os dados
   para o William no WhatsApp e pede confirmação de nome/unidade/telefone.
6. **Encerramento** — protocolo + aviso: se ninguém responder em 15 min,
   mandar `URGENTE` (o bot aciona o William de novo).
7. **Registro** — todos os chamados ficam em `GET /chamados` (JSON).

## Como ligar (API oficial da Meta — WhatsApp Business Cloud API)

1. **Meta Business**: crie/abra a conta em business.facebook.com e o app
   em developers.facebook.com com o produto **WhatsApp**.
2. **Número**: cadastre o número do WhatsApp Business da Medilaudo no app
   (em teste, a Meta libera um número de teste; para produção é preciso
   verificar a empresa).
3. **Token**: gere o token de acesso (temporário para teste; permanente via
   usuário de sistema para produção) e o **Phone Number ID**.
4. **Servidor**: suba este código num servidor com HTTPS pública
   (ex.: Railway, Render, Fly.io, VPS). Rode:
   ```bash
   npm install
   cp .env.example .env   # preencha os valores
   npm start
   ```
5. **Webhook**: no painel do app WhatsApp, cadastre a URL
   `https://seu-servidor/webhook` com o `VERIFY_TOKEN` do `.env` e assine
   o evento `messages`. A Meta vai chamar o `GET /webhook` para verificar.
6. **Teste**: mande "oi" para o número e percorra o fluxo. Confira o
   chamado em `GET /chamados`.

## Variáveis (.env)

| Variável | O que é |
|---|---|
| `WHATSAPP_TOKEN` | Token de acesso da Cloud API |
| `WHATSAPP_PHONE_ID` | ID do número do WhatsApp Business |
| `VERIFY_TOKEN` | Token inventado por você p/ verificar o webhook |
| `ESCALATION_PHONE` | Número do William com DDI/DDD, só dígitos (ex.: 5511999999999) |
| `PLANTAO_PHONE` | Padrão `5511975135822` — plantão Medilaudo |
| `PORT` | Padrão `3000` |

`.env.example` traz o modelo. **Nunca suba o `.env` com o token real.**

## O que falta para produção

- Trocar o estado em memória por banco de dados (Redis/Postgres) para
  não perder sessões e chamados ao reiniciar.
- Proteger `GET /chamados` com senha e/ou mandar os chamados para uma
  planilha ou sistema de tickets da Medilaudo.
- Template de mensagem aprovado na Meta para o alerta ao William (em
  produção, mensagens fora da janela de 24h exigem template).
- Timer de 15 min: hoje o `URGENTE` depende do contato mandar a palavra;
  dá para agendar uma checagem automática depois.
- Atendimento só no fim de semana: o webhook pode recusar fora do
  horário de plantão ou avisar o horário comercial.
