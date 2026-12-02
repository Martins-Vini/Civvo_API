/* Aplica no banco tudo que o painel de administração precisa. Pode rodar quantas vezes quiser:
 * só mexe no que ainda estiver faltando.
 *
 *   node migrarBanco.js
 *
 * Use o MESMO .env (mesmo banco) do servidor que o site está usando.
 */
import { pool } from './src/config/conexao.js';

async function colunaExiste(tabela, coluna) {
    const [r] = await pool.query(
        `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [tabela, coluna]
    );
    return r[0].n > 0;
}

async function valoresDoEnum(tabela, coluna) {
    const [r] = await pool.query(
        `SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [tabela, coluna]
    );
    if (!r.length) return null;
    return (String(r[0].t).match(/'([^']*)'/g) || []).map((v) => v.slice(1, -1));
}

const lista = (vals) => vals.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ');

const COLUNAS = [
    ['ONGS_PROFILES', 'is_admin', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['USERS', 'mod_status', "ENUM('NENHUM', 'OCULTO', 'SUSPENSO') NOT NULL DEFAULT 'NENHUM'"],
    ['USERS', 'mod_until', 'DATETIME NULL'],
    ['USERS', 'mod_reason', 'VARCHAR(255) NULL'],
    ['POST_COMMENT', 'is_hidden', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['POST_COMMENT', 'hidden_until', 'DATETIME NULL'],
];

async function main() {
    const [[{ banco }]] = await pool.query('SELECT DATABASE() AS banco');
    console.log(`Banco: ${banco}`);

    for (const [tabela, coluna, definicao] of COLUNAS) {
        if (await colunaExiste(tabela, coluna)) {
            console.log(`  ok        ${tabela}.${coluna}`);
        } else {
            await pool.query(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${definicao}`);
            console.log(`  CRIADA    ${tabela}.${coluna}`);
        }
    }

    /* tipo de publicação: DIALOGO no lugar de TWEET (mantém os posts que já existem) */
    const tipos = await valoresDoEnum('POSTS', 'type');
    if (!tipos) throw new Error('A coluna POSTS.type não foi encontrada.');

    if (tipos.includes('DIALOGO') && !tipos.includes('TWEET')) {
        console.log('  ok        POSTS.type já aceita DIALOGO');
    } else {
        const comAmbos = [...new Set([...tipos, 'DIALOGO'])];
        await pool.query(`ALTER TABLE POSTS MODIFY COLUMN type ENUM(${lista(comAmbos)}) NOT NULL DEFAULT 'POST'`);
        const [r] = await pool.query(`UPDATE POSTS SET type = 'DIALOGO' WHERE type = 'TWEET'`);
        const final = comAmbos.filter((v) => v !== 'TWEET');
        await pool.query(`ALTER TABLE POSTS MODIFY COLUMN type ENUM(${lista(final)}) NOT NULL DEFAULT 'POST'`);
        console.log(`  AJUSTADA  POSTS.type agora é: ${final.join(', ')} (${r.affectedRows} post(s) TWEET viraram DIALOGO)`);
    }

    console.log('\n✅ Banco pronto. Reinicie o servidor.');
}

main()
    .catch((e) => {
        console.error('\n❌ Falhou:', e.code || '', e.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await pool.end().catch(() => {});
        process.exit();
    });