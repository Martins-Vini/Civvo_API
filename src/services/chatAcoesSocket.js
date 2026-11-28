import { ErroChat } from '../models/erroChat.js';
import { montarPayload } from './chatPayload.js';

/* Eventos do cliente → servidor (todos com "ack": { ok, ... } ou { error }):
     typing          { conversationId, typing }            (sem ack; só repassa ao outro lado)
     react_message   { messageId, emoji }                  → { ok, reactions }
     edit_message    { messageId, content }                → { ok, message }
     delete_message  { messageId, scope: 'all' | 'me' }    → { ok }
     pin_message     { messageId, pinned }                 → { ok, pinned }
     presence_get    { userId }                            → { ok, presence }

   Servidor → cliente (para os dois participantes, salas `user_<id>`):
     typing, message_reaction, message_edited, message_deleted, message_pinned, presence, messages_delivered */

const TYPING_MIN_INTERVALO_MS = 800;
const MAX_CACHE = 200;

export function registrarAcoes({ io, socket, userId, model, presenca, agora = Date.now }) {
    const emitirPara = (participantes, evento, dados) => {
        const salas = [...new Set(participantes.map((p) => `user_${p}`))];
        let alvo = io;
        for (const s of salas) alvo = alvo.to(s);
        alvo.emit(evento, dados);
    };

    /* executa a ação, responde no ack e devolve erros de regra de negócio em português */
    const comAck = (fn) => async (dados = {}, ack) => {
        const responder = typeof ack === 'function' ? ack : () => {};
        try {
            responder(await fn(dados || {}));
        } catch (e) {
            if (!(e instanceof ErroChat)) console.error('Erro no socket de chat:', e);
            responder({ error: e instanceof ErroChat ? e.message : 'Não foi possível concluir. Tente de novo.' });
        }
    };

    /* ---------- "digitando…" ---------- */
    const pares = new Map(); /* conversationId → id do outro participante (ou null) */
    const ultimo = new Map(); /* conversationId → quando emitimos pela última vez */

    socket.on('typing', async (d = {}) => {
        try {
            const cid = Number(d?.conversationId);
            if (!Number.isInteger(cid) || cid <= 0) return;

            const ligado = !!d.typing;
            const t = agora();
            if (ligado && t - (ultimo.get(cid) || 0) < TYPING_MIN_INTERVALO_MS) return; /* o cliente não deve mandar mais que isso */
            ultimo.set(cid, ligado ? t : 0);

            if (!pares.has(cid)) {
                const conv = await model.participa(cid, userId);
                if (pares.size >= MAX_CACHE) pares.clear();
                pares.set(cid, conv ? (conv.user_one_id === userId ? conv.user_two_id : conv.user_one_id) : null);
            }
            const outro = pares.get(cid);
            if (!outro) return;

            io.to(`user_${outro}`).emit('typing', { conversationId: cid, userId, typing: ligado });
        } catch (e) {
            console.error('Erro no "digitando":', e);
        }
    });

    /* ---------- reações ---------- */
    socket.on('react_message', comAck(async ({ messageId, emoji }) => {
        const r = await model.reagir(messageId, userId, emoji);
        emitirPara(r.participantes, 'message_reaction', { conversationId: r.conversationId, messageId: r.messageId, reactions: r.reactions });
        return { ok: true, reactions: r.reactions };
    }));

    /* ---------- editar ---------- */
    socket.on('edit_message', comAck(async ({ messageId, content }) => {
        const r = await model.editar(messageId, userId, content);
        const m = await model.obterMensagem(r.messageId);
        const payload = montarPayload(m);
        emitirPara(r.participantes, 'message_edited', { conversationId: r.conversationId, message: payload });
        return { ok: true, message: payload };
    }));

    /* ---------- apagar ---------- */
    socket.on('delete_message', comAck(async ({ messageId, scope }) => {
        if (scope === 'me') {
            await model.apagarParaMim(messageId, userId);
            return { ok: true };
        }
        if (scope !== 'all') throw new ErroChat(400, 'Opção inválida.');
        const r = await model.apagarParaTodos(messageId, userId);
        emitirPara(r.participantes, 'message_deleted', { conversationId: r.conversationId, messageId: r.messageId });
        return { ok: true };
    }));

    /* ---------- fixar ---------- */
    socket.on('pin_message', comAck(async ({ messageId, pinned }) => {
        const r = await model.fixar(messageId, userId, !!pinned);
        emitirPara(r.participantes, 'message_pinned', { conversationId: r.conversationId, messageId: r.messageId, pinned: r.pinned });
        return { ok: true, pinned: r.pinned };
    }));

    /* ---------- presença ---------- */
    socket.on('presence_get', comAck(async ({ userId: alvo }) => {
        const p = await presenca.consultar(userId, alvo);
        if (!p) throw new ErroChat(403, 'Sem permissão.');
        return { ok: true, presence: p };
    }));
}
