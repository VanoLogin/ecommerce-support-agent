/** Prints a password hash for data/customers.json. Usage: pnpm hash-password <password> */
import { hashPassword } from "../src/domain/customers.js";

const password = process.argv[2];
if (!password) {
  console.error("Usage: pnpm hash-password <password>");
  process.exit(1);
}
console.log(hashPassword(password));
