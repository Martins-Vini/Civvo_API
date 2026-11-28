/* Online / visto por último.

   - "Online" = o usuário tem pelo menos 1 socket conectado (sala `user_<id>`).
   - Ao conectar o primeiro socket / desconectar o último, quem tem conversa com ele é avisado ('presence').
   - "Visto por último" é gravado em USERS.last_seen_at quando o último socket cai.
   - Privacidade (USERS.hide_presence): quem oculta não mostra e também não vê a presença dos outros.

   Observação: a contagem de sockets é local a esta instância do servidor. Com várias instâncias
   é preciso o adapter Redis do Socket.IO (io.in(sala).fetchSockets() passa a ver todas). */

export function criarPresenca({ io, model, agora = () => new Date() }) {
    const sala = (id) => `user_${id}`;
    const conexoes = (id) => io.sockets.adapter.rooms.get(sala(id))?.size || 0;
    const online = (id) => conexoes(id) > 0;

    const avisar = (destinos, payload) => destinos.forEach((id) => io.to(sala(id)).emit('presence', payload));

    return {
        online,

        /* chamar logo depois do socket entrar na sala `user_<id>` */
        async aoConectar(userId) {
            if (conexoes(userId) !== 1) return; /* já havia outra aba/dispositivo conectado */
            const eu = await model.presencaDe(userId);
            if (!eu || eu.oculto) return;
            avisar(await model.parceirosVisiveis(userId), { userId: Number(userId), online: true, lastSeen: null });
        },

        /* chamar no evento 'disconnect' (nesse ponto o socket já saiu da sala) */
        async aoDesconectar(userId) {
            if (conexoes(userId) > 0) return; /* ainda há outra aba/dispositivo */
            await model.atualizarVisto(userId);
            const eu = await model.presencaDe(userId);
            if (!eu || eu.oculto) return;
            avisar(await model.parceirosVisiveis(userId), {
                userId: Number(userId),
                online: false,
                lastSeen: new Date(eu.lastSeenMs ?? agora().getTime()).toISOString(),
            });
        },

        /* `viewerId` quer saber da presença de `alvoId`. Só vale entre quem tem conversa.
           Devolve { userId, online, lastSeen } | { userId, hidden: true } | null (sem permissão) */
        async consultar(viewerId, alvoId) {
            const alvo = Number(alvoId);
            if (!Number.isInteger(alvo) || alvo <= 0 || alvo === Number(viewerId)) return null;
            if (!(await model.temConversa(viewerId, alvo))) return null;

            const [eu, ele] = await Promise.all([model.presencaDe(viewerId), model.presencaDe(alvo)]);
            if (!ele || !eu) return null;
            if (eu.oculto || ele.oculto) return { userId: alvo, hidden: true };

            const on = online(alvo);
            return { userId: alvo, online: on, lastSeen: on || ele.lastSeenMs == null ? null : new Date(ele.lastSeenMs).toISOString() };
        },

        /* o usuário ligou/desligou "mostrar quando estou online" */
        async mudarPrivacidade(userId, ocultar) {
            await model.definirOcultarPresenca(userId, ocultar);
            const parceiros = await model.parceirosVisiveis(userId);

            if (ocultar) {
                /* some do radar dos outros: eles passam a ver "sem informação" */
                avisar(parceiros, { userId: Number(userId), hidden: true });
                return;
            }
            const eu = await model.presencaDe(userId);
            avisar(parceiros, {
                userId: Number(userId),
                online: online(userId),
                lastSeen: online(userId) || eu?.lastSeenMs == null ? null : new Date(eu.lastSeenMs).toISOString(),
            });
        },
    };
}
