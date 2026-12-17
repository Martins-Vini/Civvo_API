/* Teste de ponta a ponta do chatSocket.js (conexão → send_message com resposta → entrega).
   Rodar:  node --experimental-test-module-mocks --test tests/unit/chatSocketEnvio.test.mjs */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const sqls = [];
const db = { conv: { id: 5, user_one_id: 1, user_two_id: 2 }, resposta: { id: 9, sender_id: 2 }, pendentes: [] };

const consulta = async (sql, params = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    sqls.push({ q, params });
    if (/SELECT id, user_type, is_active FROM USERS/.test(q)) return [[{ id: params[0], user_type: params[0] === 1 ? 'DOADOR' : 'ONG', is_active: 1 }]];
    if (/FROM CHAT_CONVERSATIONS\s+WHERE id = \? AND/.test(q)) return [[db.conv && params[0] == db.conv.id && (params[1] === 1 || params[1] === 2) ? db.conv : undefined].filter(Boolean)];
    if (/SELECT user_type FROM USERS WHERE id = \? AND is_active/.test(q)) return [[{ user_type: 'ONG' }]];
    if (/SELECT id, sender_id FROM CHAT_MESSAGES WHERE id = \? AND conversation_id/.test(q)) return [[params[0] === 9 && params[1] === 5 ? db.resposta : undefined].filter(Boolean)];
    if (/INSERT INTO CHAT_MESSAGES/.test(q)) return [{ insertId: 77 }];
    if (/FROM CHAT_MESSAGES m\s+LEFT JOIN MOMENTS/.test(q)) {
        const ins = sqls.findLast((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q));
        const entregue = /NOW\(\), ?\?|VALUES.*NOW\(\)\)$/.test(ins.q) || /, NOW\(\)\)$/.test(ins.q);
        return [[{ id: 77, conversation_id: 5, sender_id: 1, content_encrypted: 'enc(oi)', media_type: 'text', created_at: new Date(), delivered_at: entregue ? new Date() : null, reply_to_id: ins.params[12], reply_id: ins.params[12], reply_sender_id: 2, reply_content_enc: 'enc(pergunta)', reply_media_type: 'text', forwarded: ins.params[13] }]];
    }
    if (/SELECT DISTINCT m.conversation_id/.test(q)) return [db.pendentes];
    if (/FROM USERS WHERE id = \?/.test(q) && /last_seen_ms/.test(q)) return [[{ last_seen_ms: null, hide_presence: 0 }]];
    if (/FROM CHAT_CONVERSATIONS c\s+JOIN USERS u/.test(q)) return [[]];
    return [[]];
};
mock.module(new URL('../../src/config/conexao.js', import.meta.url).href, { namedExports: { pool: { query: consulta, getConnection: async () => ({ query: consulta, beginTransaction() {}, commit() {}, rollback() {}, release() {} }) } } });
mock.module(new URL('../../src/utils/cryptoUtils.js', import.meta.url).href, { namedExports: { encryptText: (t) => `enc(${t})`, decryptText: (t) => (t == null ? null : String(t).replace(/^enc\(|\)$/g, '')) } });
mock.module('jsonwebtoken', { defaultExport: { verify: (t) => ({ userId: Number(t) }) } });

process.env.JWT_SECRET ||= 'test-secret';

const { default: setup } = await import('../../src/services/chatSocket.js');

function servidor() {
    const salas = new Map(); const emitidos = []; let mid; let aoConectar;
    const io = {
        sockets: { adapter: { rooms: salas } },
        use: (fn) => { mid = fn; }, on: (ev, fn) => { if (ev === 'connection') aoConectar = fn; },
        to(...s) { const alvo = [...s]; const op = { to: (x) => { alvo.push(x); return op; }, emit: (ev, d) => alvo.forEach((a) => emitidos.push({ sala: a, ev, d })) }; return op; },
    };
    setup(io);
    const conectar = async (userId) => {
        const handlers = {}; const socket = { data: {}, handshake: { auth: { token: String(userId) } }, emitidos: [],
            join: (s) => { if (!salas.has(s)) salas.set(s, new Set()); salas.get(s).add(socket); },
            on: (ev, fn) => { handlers[ev] = fn; }, emit: (ev, d) => socket.emitidos.push({ ev, d }), to: () => ({ emit() {} }) };
        await new Promise((ok, no) => mid(socket, (e) => (e ? no(e) : ok())));
        aoConectar(socket);
        await new Promise((r) => setImmediate(r));
        socket.chamar = (ev, d) => new Promise((ok) => handlers[ev](d, ok));
        return socket;
    };
    return { io, salas, emitidos, conectar };
}

test('responder: a mensagem sai com o resumo da citada e replyToId gravado', async () => {
    sqls.length = 0; const s = servidor(); const eu = await s.conectar(1);
    const r = await eu.chamar('send_message', { conversationId: 5, content: 'oi', mediaType: 'text', replyToId: 9, clientId: 'c1' });
    assert.ok(!r.error, r.error);
    assert.equal(r.message.replyToId, 9);
    assert.equal(r.message.replyTo.content, 'pergunta');
    assert.equal(r.message.clientId, 'c1');
    const ins = sqls.find((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q));
    assert.equal(ins.params[12], 9, 'reply_to_id gravado');
    assert.equal(ins.params[13], 0, 'forwarded = 0');
});
test('responder a mensagem de outra conversa / inexistente é recusado e nada é gravado', async () => {
    sqls.length = 0; const s = servidor(); const eu = await s.conectar(1);
    const r = await eu.chamar('send_message', { conversationId: 5, content: 'oi', mediaType: 'text', replyToId: 12345 });
    assert.match(r.error, /não existe mais/);
    assert.ok(!sqls.some((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q)));
});
test('entrega: destinatário ONLINE → já nasce entregue; OFFLINE → não', async () => {
    const s = servidor(); const eu = await s.conectar(1);
    sqls.length = 0;
    await eu.chamar('send_message', { conversationId: 5, content: 'oi', mediaType: 'text' });
    assert.match(sqls.find((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q)).q, /VALUES \(.*NULL\)$/, 'offline: delivered_at NULL');

    await s.conectar(2); /* o outro lado entra */
    sqls.length = 0;
    await eu.chamar('send_message', { conversationId: 5, content: 'oi', mediaType: 'text' });
    assert.match(sqls.find((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q)).q, /NOW\(\)\)$/, 'online: delivered_at = NOW()');
});
test('encaminhada: só vale para tipos que não são de momento', async () => {
    sqls.length = 0; const s = servidor(); const eu = await s.conectar(1);
    await eu.chamar('send_message', { conversationId: 5, content: 'oi', mediaType: 'text', forwarded: true });
    assert.equal(sqls.find((x) => /^INSERT INTO CHAT_MESSAGES/.test(x.q)).params[13], 1);
});
test('conectar marca pendências como entregues e avisa quem enviou', async () => {
    db.pendentes = [{ conversation_id: 5, outro_id: 1 }];
    const s = servidor(); await s.conectar(2);
    db.pendentes = [];
    assert.ok(s.emitidos.some((e) => e.sala === 'user_1' && e.ev === 'messages_delivered' && e.d.conversationId === 5));
});
test('presence_get sem conversa em comum é negado', async () => {
    const s = servidor(); const eu = await s.conectar(1);
    assert.ok(typeof eu.chamar === 'function');
    const r = await eu.chamar('presence_get', { userId: 999 });
    assert.ok(r.error, 'sem conversa com 999 → sem permissão');
});
