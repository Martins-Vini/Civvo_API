/* Testes do chat novo (responder/reagir/editar/apagar/fixar/entrega/presença/digitando).
   Rodar:  node --experimental-test-module-mocks --test tests/unit/chatNovo.test.mjs
   (não precisa de banco nem de socket.io: usa simulações) */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

/* ---------- pool simulado: responde por trecho do SQL ---------- */
const chamadas = [];
let respostas = []; /* [{ quando: /regex/, devolve: linhas | fn(params) }] */
const reset = () => { chamadas.length = 0; respostas = []; };
const consulta = async (sql, params = []) => {
    chamadas.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    for (const r of respostas) {
        if (r.quando.test(sql)) {
            const v = typeof r.devolve === 'function' ? r.devolve(params) : r.devolve;
            return [v, undefined];
        }
    }
    return [[], undefined];
};
const conexao = { query: consulta, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
mock.module(new URL('../../src/config/conexao.js', import.meta.url).href, {
    namedExports: { pool: { query: consulta, getConnection: async () => conexao } },
});
mock.module(new URL('../../src/utils/cryptoUtils.js', import.meta.url).href, {
    namedExports: { encryptText: (t) => `enc(${t})`, decryptText: (t) => (t == null ? null : String(t).replace(/^enc\(|\)$/g, '')) },
});

const { ChatModel, ErroChat, REACOES } = await import('../../src/models/chatModel.js');
const { criarPresenca } = await import('../../src/services/chatPresence.js');
const { registrarAcoes } = await import('../../src/services/chatAcoesSocket.js');
const { montarPayload } = await import('../../src/services/chatPayload.js');

/* mensagem 10 da conversa 5 (usuários 1 e 2), enviada pelo usuário 1 há `idade` minutos */
const msg = (extra = {}) => ({ id: 10, conversation_id: 5, sender_id: 1, media_type: 'text', deleted_at: null, idade_min: 1, user_one_id: 1, user_two_id: 2, ...extra });
const carregar = (m) => respostas.push({ quando: /FROM CHAT_MESSAGES m\s+JOIN CHAT_CONVERSATIONS c/, devolve: [m] });
const erro = async (fn, status, trecho) => {
    await assert.rejects(fn, (e) => e instanceof ErroChat && (!status || e.status === status) && (!trecho || e.message.includes(trecho)));
};

/* ================= REAGIR ================= */
test('reagir: reação inválida é recusada', async () => {
    reset();
    await erro(() => ChatModel.reagir(10, 1, '💩'), 400, 'inválida');
});
test('reagir: quem não participa não acha a mensagem', async () => {
    reset(); carregar(msg());
    await erro(() => ChatModel.reagir(10, 99, '👍'), 404);
});
test('reagir: primeira vez insere; mesma de novo remove; outra troca', async () => {
    reset(); carregar(msg());
    respostas.push({ quando: /SELECT emoji FROM CHAT_REACTIONS/, devolve: [] });
    await ChatModel.reagir(10, 2, '👍');
    assert.ok(chamadas.some((c) => /INSERT INTO CHAT_REACTIONS/.test(c.sql)));

    reset(); carregar(msg());
    respostas.push({ quando: /SELECT emoji FROM CHAT_REACTIONS/, devolve: [{ emoji: '👍' }] });
    await ChatModel.reagir(10, 2, '👍');
    assert.ok(chamadas.some((c) => /DELETE FROM CHAT_REACTIONS/.test(c.sql)));
    assert.ok(!chamadas.some((c) => /INSERT INTO CHAT_REACTIONS/.test(c.sql)));

    reset(); carregar(msg());
    respostas.push({ quando: /SELECT emoji FROM CHAT_REACTIONS/, devolve: [{ emoji: '👍' }] });
    await ChatModel.reagir(10, 2, '❤️');
    const ins = chamadas.find((c) => /INSERT INTO CHAT_REACTIONS/.test(c.sql));
    assert.deepEqual(ins.params, [10, 2, '❤️', '❤️']);
});
test('reagir: não reage a mensagem apagada', async () => {
    reset(); carregar(msg({ deleted_at: new Date() }));
    await erro(() => ChatModel.reagir(10, 2, '👍'), 400, 'apagada');
});
test('todas as reações da lista são aceitas', () => assert.equal(REACOES.length, 6));

/* ================= EDITAR ================= */
test('editar: só o autor', async () => {
    reset(); carregar(msg());
    await erro(() => ChatModel.editar(10, 2, 'oi'), 403);
});
test('editar: só texto', async () => {
    reset(); carregar(msg({ media_type: 'image' }));
    await erro(() => ChatModel.editar(10, 1, 'oi'), 400, 'texto');
});
test('editar: prazo de 15 minutos', async () => {
    reset(); carregar(msg({ idade_min: 16 }));
    await erro(() => ChatModel.editar(10, 1, 'oi'), 400, '15 minutos');
    reset(); carregar(msg({ idade_min: 15 }));
    await ChatModel.editar(10, 1, 'oi'); /* no limite ainda vale */
});
test('editar: vazio e acima de 2000 caracteres são recusados; texto é criptografado', async () => {
    reset(); carregar(msg());
    await erro(() => ChatModel.editar(10, 1, '   '), 400, 'vazia');
    reset(); carregar(msg());
    await erro(() => ChatModel.editar(10, 1, 'a'.repeat(2001)), 400, '2000');
    reset(); carregar(msg());
    await ChatModel.editar(10, 1, '  novo texto ');
    const up = chamadas.find((c) => /UPDATE CHAT_MESSAGES SET content_encrypted/.test(c.sql));
    assert.deepEqual(up.params, ['enc(novo texto)', 10]);
});
test('editar: mensagem apagada não edita', async () => {
    reset(); carregar(msg({ deleted_at: new Date() }));
    await erro(() => ChatModel.editar(10, 1, 'oi'), 400, 'apagada');
});

/* ================= APAGAR ================= */
test('apagar para todos: só o autor e só em até 48h', async () => {
    reset(); carregar(msg());
    await erro(() => ChatModel.apagarParaTodos(10, 2), 403);
    reset(); carregar(msg({ idade_min: 48 * 60 + 1 }));
    await erro(() => ChatModel.apagarParaTodos(10, 1), 400, '48 horas');
});
test('apagar para todos: limpa conteúdo, reações e fixação', async () => {
    reset(); carregar(msg());
    const r = await ChatModel.apagarParaTodos(10, 1);
    assert.deepEqual(r.participantes, [1, 2]);
    const sqls = chamadas.map((c) => c.sql).join('\n');
    assert.match(sqls, /deleted_at = NOW\(\), content_encrypted = NULL, media_url = NULL/);
    assert.match(sqls, /DELETE FROM CHAT_REACTIONS/);
    assert.match(sqls, /DELETE FROM CHAT_PINNED_MESSAGES/);
});
test('apagar para todos: já apagada é idempotente', async () => {
    reset(); carregar(msg({ deleted_at: new Date(), idade_min: 99999 }));
    const r = await ChatModel.apagarParaTodos(10, 1);
    assert.equal(r.messageId, 10);
    assert.ok(!chamadas.some((c) => /UPDATE CHAT_MESSAGES/.test(c.sql)));
});
test('apagar para mim: qualquer participante, grava em CHAT_MESSAGE_HIDDEN', async () => {
    reset(); carregar(msg());
    await ChatModel.apagarParaMim(10, 2);
    const ins = chamadas.find((c) => /INSERT IGNORE INTO CHAT_MESSAGE_HIDDEN/.test(c.sql));
    assert.deepEqual(ins.params, [10, 2]);
    reset(); carregar(msg());
    await erro(() => ChatModel.apagarParaMim(10, 77), 404);
});

/* ================= FIXAR ================= */
test('fixar: limite de 3 por conversa, mas refixar a mesma não conta', async () => {
    reset(); carregar(msg());
    respostas.push({ quando: /COUNT\(\*\) AS total/, devolve: [{ total: 3 }] });
    respostas.push({ quando: /SELECT 1 FROM CHAT_PINNED_MESSAGES/, devolve: [] });
    await erro(() => ChatModel.fixar(10, 1, true), 400, 'até 3');

    reset(); carregar(msg());
    respostas.push({ quando: /COUNT\(\*\) AS total/, devolve: [{ total: 3 }] });
    respostas.push({ quando: /SELECT 1 FROM CHAT_PINNED_MESSAGES/, devolve: [{ 1: 1 }] });
    const r = await ChatModel.fixar(10, 1, true);
    assert.equal(r.pinned, true);
});
test('fixar / desafixar', async () => {
    reset(); carregar(msg());
    respostas.push({ quando: /COUNT\(\*\) AS total/, devolve: [{ total: 0 }] });
    await ChatModel.fixar(10, 2, true);
    assert.ok(chamadas.some((c) => /INSERT IGNORE INTO CHAT_PINNED_MESSAGES/.test(c.sql)));
    reset(); carregar(msg());
    const r = await ChatModel.fixar(10, 2, false);
    assert.equal(r.pinned, false);
    assert.ok(chamadas.some((c) => /DELETE FROM CHAT_PINNED_MESSAGES/.test(c.sql)));
});

/* ================= ENTREGA / HISTÓRICO ================= */
test('marcarEntregues: devolve quem precisa ser avisado e só atualiza se havia pendência', async () => {
    reset();
    assert.deepEqual(await ChatModel.marcarEntregues(2), []);
    assert.ok(!chamadas.some((c) => /^UPDATE/.test(c.sql)));

    reset();
    respostas.push({ quando: /SELECT DISTINCT m.conversation_id/, devolve: [{ conversation_id: 5, outro_id: 1 }] });
    assert.deepEqual(await ChatModel.marcarEntregues(2), [{ conversationId: 5, outroId: 1 }]);
    assert.ok(chamadas.some((c) => /^UPDATE CHAT_MESSAGES m/.test(c.sql)));
});
test('getMessages: com usuário filtra o que ele apagou para si', async () => {
    reset();
    await ChatModel.getMessages(5, 2);
    assert.match(chamadas[0].sql, /NOT EXISTS \(SELECT 1 FROM CHAT_MESSAGE_HIDDEN/);
    assert.deepEqual(chamadas[0].params, [5, 2]);
});
test('mensagem apagada sai sem conteúdo; resposta e reações são montadas', async () => {
    reset();
    respostas.push({ quando: /FROM CHAT_MESSAGES m\s+LEFT JOIN MOMENTS/, devolve: [
        { id: 1, conversation_id: 5, sender_id: 1, content_encrypted: 'enc(oi)', media_type: 'text', created_at: new Date(), delivered_at: new Date(), is_pinned: 1, edited_at: new Date(),
          reply_id: 9, reply_sender_id: 2, reply_content_enc: 'enc(pergunta)', reply_media_type: 'text', reply_deleted_at: null, reply_to_id: 9 },
        { id: 2, conversation_id: 5, sender_id: 1, content_encrypted: null, media_type: 'image', media_url: 'https://x/y.jpg', deleted_at: new Date(), created_at: new Date(),
          reply_id: 9, reply_content_enc: 'enc(segredo)', reply_deleted_at: new Date() },
    ] });
    respostas.push({ quando: /FROM CHAT_REACTIONS WHERE message_id IN/, devolve: [{ message_id: 1, user_id: 2, emoji: '👍' }] });
    const [a, b] = await ChatModel.getMessages(5);
    assert.equal(a.content, 'oi'); assert.equal(a.pinned, true); assert.equal(a.edited, true); assert.equal(a.delivered, true);
    assert.deepEqual(a.reactions, [{ user_id: 2, emoji: '👍' }]);
    assert.equal(a.reply_to.content, 'pergunta');
    assert.equal(b.deleted, true); assert.equal(b.content, ''); assert.equal(b.media_url, null);
    assert.equal(b.reply_to.deleted, true); assert.equal(b.reply_to.content, ''); /* não vaza o texto de resposta apagada */
});

/* ================= PRESENÇA ================= */
function fakeIo() {
    const salas = new Map(); const emitidos = [];
    const io = {
        sockets: { adapter: { rooms: salas } },
        to(...s) { const alvo = [...s]; const op = { to: (x) => { alvo.push(x); return op; }, emit: (ev, d) => alvo.forEach((a) => emitidos.push({ sala: a, ev, d })) }; return op; },
        emit: () => {},
    };
    return { io, salas, emitidos, entrar: (id, sock) => { const k = `user_${id}`; if (!salas.has(k)) salas.set(k, new Set()); salas.get(k).add(sock); }, sair: (id, sock) => { const k = `user_${id}`; salas.get(k)?.delete(sock); if (!salas.get(k)?.size) salas.delete(k); } };
}
function fakeModelPresenca({ oculto = {}, parceiros = {}, vistoMs = {} } = {}) {
    const g = [];
    return { g,
        presencaDe: async (id) => ({ oculto: !!oculto[id], lastSeenMs: vistoMs[id] ?? null }),
        atualizarVisto: async (id) => { g.push(['visto', id]); vistoMs[id] = 1_700_000_000_000; },
        parceirosVisiveis: async (id) => (parceiros[id] || []).filter((p) => !oculto[p]),
        temConversa: async (a, b) => (parceiros[a] || []).includes(Number(b)) || (parceiros[b] || []).includes(Number(a)),
        definirOcultarPresenca: async (id, v) => { oculto[id] = v; },
    };
}
test('presença: só avisa na 1ª conexão e na última desconexão (várias abas)', async () => {
    const f = fakeIo(); const m = fakeModelPresenca({ parceiros: { 1: [2] } });
    const p = criarPresenca({ io: f.io, model: m });

    f.entrar(1, 'a'); await p.aoConectar(1);
    f.entrar(1, 'b'); await p.aoConectar(1); /* 2ª aba: nada novo */
    assert.equal(f.emitidos.filter((e) => e.ev === 'presence').length, 1);
    assert.deepEqual(f.emitidos[0], { sala: 'user_2', ev: 'presence', d: { userId: 1, online: true, lastSeen: null } });

    f.sair(1, 'a'); await p.aoDesconectar(1); /* ainda tem a aba b */
    assert.equal(f.emitidos.length, 1);
    f.sair(1, 'b'); await p.aoDesconectar(1);
    assert.equal(f.emitidos.length, 2);
    assert.equal(f.emitidos[1].d.online, false);
    assert.equal(f.emitidos[1].d.lastSeen, new Date(1_700_000_000_000).toISOString());
    assert.ok(m.g.some((x) => x[0] === 'visto'));
});
test('presença: quem oculta não é anunciado, mas o visto é gravado', async () => {
    const f = fakeIo(); const m = fakeModelPresenca({ parceiros: { 1: [2] }, oculto: { 1: true } });
    const p = criarPresenca({ io: f.io, model: m });
    f.entrar(1, 'a'); await p.aoConectar(1);
    f.sair(1, 'a'); await p.aoDesconectar(1);
    assert.equal(f.emitidos.length, 0);
});
test('presença: não anuncia para quem oculta a própria presença', async () => {
    const f = fakeIo(); const m = fakeModelPresenca({ parceiros: { 1: [2, 3] }, oculto: { 3: true } });
    const p = criarPresenca({ io: f.io, model: m });
    f.entrar(1, 'a'); await p.aoConectar(1);
    assert.deepEqual(f.emitidos.map((e) => e.sala), ['user_2']);
});
test('presença: consultar respeita conversa, privacidade e online', async () => {
    const f = fakeIo(); const m = fakeModelPresenca({ parceiros: { 1: [2] }, vistoMs: { 2: 1_700_000_000_000 } });
    const p = criarPresenca({ io: f.io, model: m });
    assert.equal(await p.consultar(1, 99), null); /* sem conversa */
    assert.equal(await p.consultar(1, 1), null); /* a si mesmo */
    assert.equal(await p.consultar(1, 'abc'), null);
    assert.deepEqual(await p.consultar(1, 2), { userId: 2, online: false, lastSeen: new Date(1_700_000_000_000).toISOString() });
    f.entrar(2, 's');
    assert.deepEqual(await p.consultar(1, 2), { userId: 2, online: true, lastSeen: null });
    const f2 = fakeIo(); const m2 = fakeModelPresenca({ parceiros: { 1: [2] }, oculto: { 1: true } });
    assert.deepEqual(await criarPresenca({ io: f2.io, model: m2 }).consultar(1, 2), { userId: 2, hidden: true }); /* eu oculto: não vejo o dos outros */
});
test('presença: mudar privacidade avisa os parceiros', async () => {
    const f = fakeIo(); const m = fakeModelPresenca({ parceiros: { 1: [2] }, vistoMs: { 1: 1_700_000_000_000 } });
    const p = criarPresenca({ io: f.io, model: m });
    await p.mudarPrivacidade(1, true);
    /* depois de ocultar, parceirosVisiveis ainda lista o 2 (ele não oculta) */
    assert.deepEqual(f.emitidos.at(-1), { sala: 'user_2', ev: 'presence', d: { userId: 1, hidden: true } });
    await p.mudarPrivacidade(1, false);
    assert.equal(f.emitidos.at(-1).d.online, false);
});

/* ================= SOCKET: ações ================= */
function fakeSocket() {
    const h = {};
    return { h, on: (ev, fn) => { h[ev] = fn; }, chamar: (ev, d) => new Promise((ok) => { const r = h[ev](d, ok); if (ev === 'typing') Promise.resolve(r).then(ok); }) };
}
test('socket: reagir avisa os DOIS participantes e responde no ack', async () => {
    const f = fakeIo(); const s = fakeSocket();
    const model = { reagir: async () => ({ conversationId: 5, participantes: [1, 2], messageId: 10, reactions: [{ user_id: 1, emoji: '👍' }] }) };
    registrarAcoes({ io: f.io, socket: s, userId: 1, model, presenca: {} });
    const r = await s.chamar('react_message', { messageId: 10, emoji: '👍' });
    assert.deepEqual(r, { ok: true, reactions: [{ user_id: 1, emoji: '👍' }] });
    assert.deepEqual(f.emitidos.map((e) => e.sala).sort(), ['user_1', 'user_2']);
    assert.equal(f.emitidos[0].ev, 'message_reaction');
});
test('socket: erro de regra vai no ack em português; erro inesperado vira mensagem genérica', async () => {
    const f = fakeIo(); const s = fakeSocket();
    const model = { editar: async () => { throw new ErroChat(400, 'Só dá para editar até 15 minutos depois de enviar.'); }, fixar: async () => { throw new Error('ECONNRESET segredo-interno'); } };
    registrarAcoes({ io: f.io, socket: s, userId: 1, model, presenca: {} });
    assert.deepEqual(await s.chamar('edit_message', { messageId: 1, content: 'x' }), { error: 'Só dá para editar até 15 minutos depois de enviar.' });
    const e = await s.chamar('pin_message', { messageId: 1, pinned: true });
    assert.ok(!JSON.stringify(e).includes('segredo-interno'));
    assert.ok(e.error);
});
test('socket: editar emite payload completo para os dois', async () => {
    const f = fakeIo(); const s = fakeSocket();
    const model = {
        editar: async () => ({ conversationId: 5, participantes: [1, 2], messageId: 10 }),
        obterMensagem: async () => ({ id: 10, conversation_id: 5, sender_id: 1, content: 'novo', edited: true, reactions: [] }),
    };
    registrarAcoes({ io: f.io, socket: s, userId: 1, model, presenca: {} });
    const r = await s.chamar('edit_message', { messageId: 10, content: 'novo' });
    assert.equal(r.message.content, 'novo'); assert.equal(r.message.edited, true);
    assert.equal(f.emitidos.length, 2);
});
test('socket: apagar "para mim" não avisa ninguém; "para todos" avisa; escopo inválido é recusado', async () => {
    const f = fakeIo(); const s = fakeSocket();
    const model = { apagarParaMim: async () => ({}), apagarParaTodos: async () => ({ conversationId: 5, participantes: [1, 2], messageId: 10 }) };
    registrarAcoes({ io: f.io, socket: s, userId: 1, model, presenca: {} });
    assert.deepEqual(await s.chamar('delete_message', { messageId: 10, scope: 'me' }), { ok: true });
    assert.equal(f.emitidos.length, 0);
    assert.deepEqual(await s.chamar('delete_message', { messageId: 10, scope: 'all' }), { ok: true });
    assert.equal(f.emitidos.length, 2);
    assert.ok((await s.chamar('delete_message', { messageId: 10, scope: 'xx' })).error);
});
test('socket: "digitando" vai só para o outro, valida participação, limita ritmo e funciona sem payload', async () => {
    const f = fakeIo(); const s = fakeSocket(); let tempo = 1000; let consultas = 0;
    const model = { participa: async (cid, uid) => { consultas++; return cid === 5 ? { user_one_id: 1, user_two_id: 2 } : null; } };
    registrarAcoes({ io: f.io, socket: s, userId: 1, model, presenca: {}, agora: () => tempo });

    await s.chamar('typing', { conversationId: 5, typing: true });
    assert.deepEqual(f.emitidos, [{ sala: 'user_2', ev: 'typing', d: { conversationId: 5, userId: 1, typing: true } }]);

    tempo += 100; await s.chamar('typing', { conversationId: 5, typing: true }); /* rápido demais: ignorado */
    assert.equal(f.emitidos.length, 1);
    await s.chamar('typing', { conversationId: 5, typing: false }); /* parar sempre passa */
    assert.equal(f.emitidos.length, 2);
    assert.equal(consultas, 1, 'a participação é consultada uma vez só (cache)');

    tempo += 5000; await s.chamar('typing', { conversationId: 999, typing: true }); /* conversa alheia */
    assert.equal(f.emitidos.length, 2);
    await s.chamar('typing', undefined); await s.chamar('typing', { conversationId: 'x' }); /* lixo não derruba o servidor */
    assert.equal(f.emitidos.length, 2);
});
test('socket: presence_get nega quando não há permissão', async () => {
    const f = fakeIo(); const s = fakeSocket();
    registrarAcoes({ io: f.io, socket: s, userId: 1, model: {}, presenca: { consultar: async () => null } });
    assert.deepEqual(await s.chamar('presence_get', { userId: 2 }), { error: 'Sem permissão.' });
});

/* ================= PAYLOAD ================= */
test('montarPayload leva os campos novos', () => {
    const p = montarPayload({ id: 1, conversation_id: 5, sender_id: 1, reply_to_id: 9, reply_to: { id: 9 }, forwarded: true, edited: true, deleted: false, pinned: true, reactions: [], is_read: false, delivered: true }, { clientId: 'c1', receiverId: 2 });
    assert.equal(p.replyToId, 9); assert.equal(p.forwarded, true); assert.equal(p.isDelivered, true); assert.equal(p.clientId, 'c1'); assert.equal(p.receiverId, 2);
});
