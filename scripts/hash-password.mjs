import bcrypt from "bcryptjs";

const pw = process.argv[2];
if (!pw) {
  console.error('Guna: npm run hash-password -- "katalaluan-kau"');
  process.exit(1);
}
const hash = await bcrypt.hash(pw, 12);
// Next.js mengembangkan "$" dalam .env, jadi setiap "$" mesti ditulis sebagai "\$".
const escaped = hash.replace(/\$/g, "\\$");
console.log("\nSalin baris ini ke dalam fail .env:\n");
console.log(`MASTER_PASSWORD_HASH=${escaped}\n`);
