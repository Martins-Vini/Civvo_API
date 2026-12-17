import crypto from 'crypto';

const IV_LENGTH = 16;
let fallbackDevKey = null;

/**
 * Resolve a chave AES-256 (32 bytes = 64 caracteres hex) usada para criptografar mensagens do chat.
 * Em produção, a ausência ou formato inválido falha imediatamente para evitar perda silenciosa do histórico.
 */
export function getChatEncryptionKey() {
    const raw = String(process.env.CHAT_SECRET_KEY || '').trim();

    if (raw) {
        if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
            throw new Error('CHAT_SECRET_KEY inválida: informe exatamente 64 caracteres hexadecimais (32 bytes).');
        }
        return Buffer.from(raw, 'hex');
    }

    if (process.env.NODE_ENV === 'production') {
        throw new Error('CHAT_SECRET_KEY não está definida no .env em produção.');
    }

    if (!fallbackDevKey) {
        if (process.env.NODE_ENV !== 'test') {
            console.warn('⚠️ CHAT_SECRET_KEY não definida: usando chave temporária apenas para desenvolvimento.');
        }
        fallbackDevKey = crypto.randomBytes(32);
    }

    return fallbackDevKey;
}

export function encryptText(text) {
    if (!text) return null;
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-cbc', getChatEncryptionKey(), iv);
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + encrypted;
}

export function decryptText(text) {
    if (!text) return null;
    try {
        const textParts = text.split(':');
        const iv = Buffer.from(textParts.shift(), 'hex');
        const encryptedText = Buffer.from(textParts.join(':'), 'hex');
        const decipher = crypto.createDecipheriv('aes-256-cbc', getChatEncryptionKey(), iv);
        let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch (error) {
        return '[Mensagem criptografada]';
    }
}
