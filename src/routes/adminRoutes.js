import { Router } from 'express';
import AdminController from '../controllers/adminController.js';
import multer from 'multer';
import { verificarAdmin } from '../middlewares/authAdminMiddleware.js';

const router = Router();

/* Não existe mais rota de cadastro: administradores só são criados pelo script (node gerarAdmin.js). */
router.post('/login', AdminController.login);

const qualquerAdmin = verificarAdmin();
const soSuperAdmin = verificarAdmin(['SUPER ADMIN']);

router.get('/me', qualquerAdmin, AdminController.me);

/* denúncias */
router.get('/denuncias', qualquerAdmin, AdminController.listarDenuncias);
router.put('/denuncias/:id', qualquerAdmin, AdminController.atualizarDenuncia);
router.get('/denuncias/comentarios', qualquerAdmin, AdminController.listarDenunciasComentarios);
router.put('/denuncias/comentarios/:id', qualquerAdmin, AdminController.atualizarDenunciaComentario);

/* perfis: ocultar / suspender / restaurar (qualquer admin); excluir a conta de vez (só SUPER ADMIN) */
router.get('/usuarios', qualquerAdmin, AdminController.listarUsuarios);
router.post('/usuarios/:id/moderar', qualquerAdmin, AdminController.moderarUsuario);
router.delete('/usuarios/:id', soSuperAdmin, AdminController.excluirUsuario);

/* publicações e comentários */
router.delete('/posts/:id', qualquerAdmin, AdminController.excluirPost);
router.delete('/comentarios/:id', qualquerAdmin, AdminController.excluirComentario);
router.post('/comentarios/:id/ocultar', qualquerAdmin, AdminController.ocultarComentario);
router.post('/comentarios/:id/mostrar', qualquerAdmin, AdminController.mostrarComentario);

/* diálogo do admin (único tipo de publicação dele, além dos Momentos): texto + até 4 imagens/vídeos (multipart, campo "midias") */
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 4 },
    fileFilter: (req, file, cb) =>
        /^(image\/|video\/(mp4|webm|quicktime)$)/.test(file.mimetype || '')
            ? cb(null, true)
            : cb(new Error('Envie imagens ou vídeos (mp4, webm ou mov).')),
});

const receberMidias = (req, res, next) =>
    upload.array('midias', 4)(req, res, (erro) => {
        if (!erro) return next();
        const msg = erro.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais (máximo de 50 MB).' : erro.message;
        return res.status(400).json({ error: msg });
    });

router.post('/dialogos', qualquerAdmin, receberMidias, AdminController.criarDialogo);
router.put('/dialogos/:id', qualquerAdmin, AdminController.editarDialogo);

export default router;