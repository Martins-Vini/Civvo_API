/**
 * Retorna o segredo JWT configurado em ambiente.
 * Sem fallback padrão conhecido para impedir a assinatura/forjamento de tokens.
 */
export function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('JWT_SECRET não está definido no .env');
    }
    return secret;
}
