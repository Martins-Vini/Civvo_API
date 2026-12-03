import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import cors from "cors";
import rotasAuth from "./src/routes/authRoutes.js";
import ongRoutes from './src/routes/ongRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import postRoutes from './src/routes/postRoutes.js';
import momentRoutes from './src/routes/momentsRoutes.js';
import momentExtraRoutes from './src/routes/momentExtraRouter.js';
import donationRoutes from './src/routes/donationRoutes.js';
import donorRoutes from './src/routes/donorRoutes.js';
import followerRoutes from './src/routes/followerRoutes.js';
import notificationRoutes from './src/routes/notificationRoutes.js';
import commentReportRoutes from './src/routes/commentReportRoutes.js';
import perfilRoutes from './src/routes/perfilRoutes.js';
import setupChatSocket from './src/services/chatSocket.js';
import chatRoutes from './src/routes/chatRoutes.js';
import partnershipRoutes from './src/routes/partnershipRoutes.js';
import searchRoutes from './src/routes/searchRoutes.js';
import demandRoutes from './src/routes/demandRoutes.js';
import resourceRoutes from './src/routes/resourceRoutes.js';
import financeRoutes from './src/routes/financeRoutes.js';
import volunteerRoutes from './src/routes/volunteerRoutes.js';
import { iniciarCron } from './src/services/cronService.js';

const server = express();                  // O teu express mantido intacto
const httpServer = createServer(server);   // Servidor HTTP necessário para o WebSocket
const door = 8080;

const allowedOrigins = [
  'http://localhost:5173',
  'https://civvoprojeto.vercel.app'
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.indexOf(origin) !== -1 || origin.endsWith('.vercel.app')) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  allowedHeaders: ['Content-Type', 'Authorization', 'ngrok-skip-browser-warning'],
};

// Inicializa o Socket.io usando as mesmas regras de CORS
const io = new Server(httpServer, {
  cors: corsOptions
});
server.set('io', io); // permite que as rotas REST do chat emitam eventos em tempo real

// Ativa os eventos do chat em tempo real
setupChatSocket(io);

server.use(express.json());
server.use(cors(corsOptions));

server.get("/teste", (req, res) => {
    res.json({ message: "Servidor rodando com sucesso!" });
});

// Suas rotas usando o `server` do Express normalmente
server.use("/api/auth", rotasAuth);
server.use("/api/ong", ongRoutes);
server.use('/api/admin', adminRoutes);
server.use('/api/posts', postRoutes);
server.use('/api/moments', momentExtraRoutes); // upload, "visto" e exclusão de momentos (antes do momentRoutes)
server.use('/api/moments', momentRoutes);
server.use('/api/donations', donationRoutes);
server.use('/api/donor', donorRoutes);
server.use('/api/followers', followerRoutes);
server.use('/api/comentarios', commentReportRoutes); // Denúncia de comentários
server.use('/api/notificacoes', notificationRoutes);
server.use('/api/perfil', perfilRoutes); // Perfil completo e editável (ONG e doador) // Chaves Pix (remetente do doador / recebimento da ONG) // Notificações (novas publicações de quem você segue)
server.use('/api/chat', chatRoutes);
server.use('/api/parcerias', partnershipRoutes); // Solicitações de parceria entre ONGs (substitui "voluntariado" entre ONGs)
server.use('/api/buscar', searchRoutes); // Busca unificada (ONGs e Doadores)
server.use('/api/demands', demandRoutes); // Painel de gestão da ONG: Demandas (Kanban)
server.use('/api/resources', resourceRoutes); // Painel de gestão da ONG: Recursos (estoque)
server.use('/api/finance', financeRoutes); // Painel de gestão da ONG: Finanças
server.use('/api/volunteers', volunteerRoutes); // Painel de gestão da ONG: Voluntários

const PORT = process.env.PORT || door;

// O listen é chamado no httpServer para subir o Express e o WebSocket juntos
httpServer.listen(PORT, () => {
    console.log(`Servidor ligado na rota http://localhost:${PORT}`);
    iniciarCron(); // expira doações pendentes vencidas
});