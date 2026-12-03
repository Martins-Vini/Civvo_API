import { pool } from '../config/conexao.js';
import { ChatModel } from '../models/chatModel.js';
import { ErroChat } from '../models/erroChat.js';

function responderErro(res, erro, padrao) {
    if (erro instanceof ErroChat) {
        return res.status(erro.status || 400).json({ error: erro.message });
    }
    console.error(padrao, erro);
    return res.status(500).json({ error: padrao });
}

export class ChatController {
    /* POST /api/chat/conversation — garante/cria conversa entre usuário autenticado e receiverId */
    static async garantirConversa(req, res) {
        try {
            const senderId = Number(req.userId || req.usuario?.id);
            const receiverId = Number(req.body?.receiverId);

            if (!Number.isInteger(senderId) || senderId <= 0) {
                return res.status(401).json({ error: 'Sessão inválida.' });
            }
            if (!Number.isInteger(receiverId) || receiverId <= 0) {
                return res.status(400).json({ error: 'Destinatário inválido.' });
            }
            if (senderId === receiverId) {
                return res.status(400).json({ error: 'Não é possível iniciar conversa consigo mesmo.' });
            }

            const [usuarios] = await pool.query(
                'SELECT id, user_type, is_active FROM USERS WHERE id IN (?, ?)',
                [senderId, receiverId]
            );

            const remetente = usuarios.find((u) => Number(u.id) === senderId);
            const destinatario = usuarios.find((u) => Number(u.id) === receiverId);

            if (!remetente || !remetente.is_active) {
                return res.status(403).json({ error: 'Sua conta não está ativa.' });
            }
            if (!destinatario || !destinatario.is_active) {
                return res.status(404).json({ error: 'Destinatário indisponível.' });
            }

            const tipos = [remetente.user_type, destinatario.user_type];
            const envolveOng = tipos.includes('ONG');
            const ambosDoadores = remetente.user_type === 'DOADOR' && destinatario.user_type === 'DOADOR';

            // Permite ONG <-> DOADOR, ONG <-> ONG e DOADOR <-> DOADOR (com pedido PENDENTE/ACEITA no ChatModel)
            if (!envolveOng && !ambosDoadores) {
                return res.status(403).json({ error: 'Conversa não permitida.' });
            }

            const conversation = await ChatModel.getOrCreateConversation(senderId, receiverId);
            return res.status(200).json({ conversation });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao iniciar conversa.');
        }
    }

    /* GET /api/chat/conversations */
    static async listarConversas(req, res) {
        try {
            const userId = Number(req.userId || req.usuario?.id);
            const conversations = await ChatModel.listConversations(userId);
            return res.status(200).json({ conversations });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao listar conversas.');
        }
    }

    /* GET /api/chat/conversations/:id/messages */
    static async listarMensagens(req, res) {
        try {
            const userId = Number(req.userId || req.usuario?.id);
            const conversationId = Number(req.params.id);
            const conv = await ChatModel.participa(conversationId, userId);
            if (!conv) return res.status(403).json({ error: 'Você não participa desta conversa.' });

            const messages = await ChatModel.getMessages(conversationId, userId);
            return res.status(200).json({ messages });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao buscar mensagens.');
        }
    }

    /* PUT /api/chat/conversations/:id/read */
    static async marcarLida(req, res) {
        try {
            const userId = Number(req.userId || req.usuario?.id);
            const conversationId = Number(req.params.id);
            const conv = await ChatModel.participa(conversationId, userId);
            if (!conv) return res.status(403).json({ error: 'Você não participa desta conversa.' });

            await ChatModel.markAsRead(conversationId, userId);
            return res.status(200).json({ ok: true });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao marcar conversa como lida.');
        }
    }

    /* GET /api/chat/privacidade */
    static async obterPrivacidade(req, res) {
        try {
            const userId = Number(req.userId || req.usuario?.id);
            const presenca = await ChatModel.presencaDe(userId);
            return res.status(200).json({ ocultarPresenca: !!presenca?.oculto });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao consultar privacidade.');
        }
    }

    /* PUT /api/chat/privacidade */
    static async definirPrivacidade(req, res) {
        try {
            const userId = Number(req.userId || req.usuario?.id);
            const ocultar = !!req.body?.ocultarPresenca;
            if (req.app?.get('io')?.presenca) {
                await req.app.get('io').presenca.mudarPrivacidade(userId, ocultar);
            } else {
                await ChatModel.definirOcultarPresenca(userId, ocultar);
            }
            return res.status(200).json({ ocultarPresenca: ocultar });
        } catch (erro) {
            return responderErro(res, erro, 'Erro ao atualizar privacidade.');
        }
    }
}