import { Router } from 'express';
import AdminController from '../controllers/adminController.js';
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

/* tweet do admin (único tipo de publicação dele, além dos Momentos) */
router.post('/tweets', qualquerAdmin, AdminController.criarTweet);

export default router;