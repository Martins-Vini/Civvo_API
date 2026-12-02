import { v2 as cloudinary } from 'cloudinary';
import { cloudinaryConfigurado } from './enviarImagem.js';

/* Envia uma imagem OU um vídeo (arquivo do multer, em memória) para o Cloudinary e devolve a URL https.
   Usa a mesma configuração do Cloudinary que enviarImagem.js já carrega. */
export async function enviarMidia(arquivo, pasta = 'civvo/dialogos') {
    if (!cloudinaryConfigurado()) {
        throw new Error('O envio de arquivos não está configurado no servidor (Cloudinary).');
    }

    const ehVideo = String(arquivo.mimetype || '').startsWith('video/');

    return new Promise((resolve, reject) => {
        const envio = cloudinary.uploader.upload_stream(
            { folder: pasta, resource_type: ehVideo ? 'video' : 'image' },
            (erro, resultado) => (erro || !resultado ? reject(erro || new Error('Falha no envio.')) : resolve(resultado.secure_url))
        );
        envio.end(arquivo.buffer);
    });
}