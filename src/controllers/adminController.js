import AdminModel, { AdminError } from '../models/adminModel.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { getJwtSecret } from '../middlewares/authAdminMiddleware.js';
import { enviarMidia } from '../utils/enviarMidia.js';

/* ---- limite de tentativas de login (em memória: 5 erros por IP + e-mail a cada 15 min) ---- */
const MAX_TENTATIVAS = 5;
const JANELA_MS = 15 * 60 * 1000;
const tentativas = new Map();

const bloqueado = (chave) => {
    const t = tentativas.get(chave);
    if (!t) return false;
    if (Date.now() > t.ate) {
        tentativas.delete(chave);
        return false;
    }
    return t.n >= MAX_TENTATIVAS;
};

const registrarFalha = (chave) => {
    const t = tentativas.get(chave);
    if (!t || Date.now() > t.ate) tentativas.set(chave, { n: 1, ate: Date.now() + JANELA_MS });
    else t.n += 1;
};

/* hash de mentira: gasta o mesmo tempo quando o e-mail não existe (não revela quais e-mails são admins) */
const HASH_FALSO = bcrypt.hashSync('civvo-hash-falso', 12);

const idValido = (v) => Number.isInteger(Number(v)) && Number(v) > 0;

function responderErro(res, error, mensagemPadrao) {
    if (error instanceof AdminError) return res.status(error.status).json({ error: error.message });
    console.error(mensagemPadrao, error);
    /* o banco ainda não conhece o tipo DIALOGO: a migração não foi rodada */
    if (error?.code === 'WARN_DATA_TRUNCATED' && /type/i.test(error.sqlMessage || error.message || '')) {
        return res.status(500).json({ error: 'O banco de dados ainda não aceita diálogos. Rode o migracao_dialogo.sql e tente de novo.' });
    }
    /* rota só de administradores: mostra o motivo real para facilitar achar o problema */
    const motivo = [error?.code, error?.sqlMessage || error?.message].filter(Boolean).join(': ').slice(0, 180);
    return res.status(500).json({ error: motivo ? `${mensagemPadrao} (${motivo})` : mensagemPadrao });
}

class AdminController {
    static async login(req, res) {
        try {
            const { email, password } = req.body || {};

            if (!email || !password) {
                return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
            }

            const emailNorm = String(email).trim().toLowerCase();
            const chave = `${req.ip}|${emailNorm}`;

            if (bloqueado(chave)) {
                return res.status(429).json({ error: 'Muitas tentativas. Tente novamente em alguns minutos.' });
            }

            const admin = await AdminModel.buscarPorEmail(emailNorm);
            const senhaValida = await bcrypt.compare(String(password), admin?.password_hash || HASH_FALSO);

            if (!admin || !senhaValida || !admin.user_active || !admin.admin_active) {
                registrarFalha(chave);
                return res.status(401).json({ error: 'Credenciais inválidas.' });
            }

            tentativas.delete(chave);

            const token = jwt.sign(
                {
                    id: admin.id,
                    userId: admin.id,
                    userType: 'ADMIN',
                    roleLevel: admin.role_level,
                    adminProfileId: admin.admin_profile_id,
                    ongProfileId: admin.ong_profile_id,
                },
                getJwtSecret(),
                { expiresIn: '24h' }
            );

            return res.status(200).json({
                message: 'Login realizado com sucesso!',
                token,
                admin: {
                    id: admin.id,
                    email: admin.email,
                    nome_completo: admin.nome_completo,
                    role_level: admin.role_level,
                    ong_profile_id: admin.ong_profile_id,
                },
            });
        } catch (error) {
            return responderErro(res, error, 'Erro ao realizar login.');
        }
    }

    static async me(req, res) {
        try {
            const admin = await AdminModel.perfilPorUserId(req.userId);
            if (!admin) return res.status(404).json({ error: 'Administrador não encontrado.' });
            return res.status(200).json(admin);
        } catch (error) {
            return responderErro(res, error, 'Erro ao carregar o perfil do administrador.');
        }
    }

    /* ---------------- denúncias ---------------- */
    static async listarDenuncias(req, res) {
        try {
            return res.status(200).json(await AdminModel.listarDenuncias());
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar denúncias.');
        }
    }

    static async atualizarDenuncia(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Denúncia inválida.' });
            const ok = await AdminModel.atualizarStatusDenuncia('POST_REPORTS', req.params.id, req.body?.status);
            if (!ok) return res.status(404).json({ error: 'Denúncia não encontrada.' });
            return res.status(200).json({ message: 'Status da denúncia atualizado com sucesso!' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao atualizar denúncia.');
        }
    }

    static async listarDenunciasComentarios(req, res) {
        try {
            return res.status(200).json(await AdminModel.listarDenunciasComentarios());
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar denúncias de comentários.');
        }
    }

    static async atualizarDenunciaComentario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Denúncia inválida.' });
            const ok = await AdminModel.atualizarStatusDenuncia('COMMENT_REPORTS', req.params.id, req.body?.status);
            if (!ok) return res.status(404).json({ error: 'Denúncia não encontrada.' });
            return res.status(200).json({ message: 'Status da denúncia atualizado com sucesso!' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao atualizar denúncia.');
        }
    }

    /* ---------------- perfis ---------------- */
    static async listarUsuarios(req, res) {
        try {
            const usuarios = await AdminModel.listarUsuarios({
                q: req.query.q,
                tipo: req.query.tipo,
                status: req.query.status,
            });
            return res.status(200).json({ usuarios });
        } catch (error) {
            return responderErro(res, error, 'Erro ao listar usuários.');
        }
    }

    static async moderarUsuario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Usuário inválido.' });
            const r = await AdminModel.moderarUsuario(req.userId, Number(req.params.id), req.body || {});
            return res.status(200).json({ message: 'Moderação aplicada.', ...r });
        } catch (error) {
            return responderErro(res, error, 'Erro ao moderar o usuário.');
        }
    }

    static async excluirUsuario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Usuário inválido.' });
            await AdminModel.excluirUsuario(req.userId, Number(req.params.id));
            return res.status(200).json({ message: 'Conta excluída permanentemente.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir o usuário.');
        }
    }

    /* ---------------- publicações e comentários ---------------- */
    static async excluirPost(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Publicação inválida.' });
            await AdminModel.excluirPost(req.userId, Number(req.params.id));
            return res.status(200).json({ message: 'Publicação excluída.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir a publicação.');
        }
    }

    static async excluirComentario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Comentário inválido.' });
            await AdminModel.excluirComentario(req.userId, Number(req.params.id));
            return res.status(200).json({ message: 'Comentário excluído.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao excluir o comentário.');
        }
    }

    static async ocultarComentario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Comentário inválido.' });
            const r = await AdminModel.ocultarComentario(req.userId, Number(req.params.id), req.body?.duracao_horas);
            return res.status(200).json({ message: 'Comentário ocultado.', ...r });
        } catch (error) {
            return responderErro(res, error, 'Erro ao ocultar o comentário.');
        }
    }

    static async mostrarComentario(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Comentário inválido.' });
            await AdminModel.mostrarComentario(req.userId, Number(req.params.id));
            return res.status(200).json({ message: 'Comentário visível novamente.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao reexibir o comentário.');
        }
    }

    /* ---------------- diálogos do admin ---------------- */
    static async criarDialogo(req, res) {
        try {
            if (!req.adminOngId) {
                return res.status(409).json({ error: 'Este admin não tem perfil público. Rode node gerarAdmin.js novamente.' });
            }
            const media = [];
            for (const f of req.files || []) {
                const ehVideo = f.mimetype.startsWith('video/');
                if (!ehVideo && f.size > 8 * 1024 * 1024) {
                    return res.status(400).json({ error: 'Cada imagem pode ter no máximo 8 MB.' });
                }
                media.push({ url: await enviarMidia(f), type: ehVideo ? 'VIDEO' : 'IMAGE' });
            }

            const postId = await AdminModel.criarDialogo(req.userId, req.adminOngId, { caption: req.body?.caption, media });
            return res.status(201).json({ message: 'Publicado!', postId });
        } catch (error) {
            return responderErro(res, error, 'Erro ao publicar.');
        }
    }

    static async editarDialogo(req, res) {
        try {
            if (!idValido(req.params.id)) return res.status(400).json({ error: 'Diálogo inválido.' });
            await AdminModel.editarDialogo(req.userId, req.adminOngId, req.roleLevel, Number(req.params.id), req.body?.caption);
            return res.json({ message: 'Diálogo atualizado.' });
        } catch (error) {
            return responderErro(res, error, 'Erro ao editar o diálogo.');
        }
    }
}

export default AdminController;