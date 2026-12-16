import { loginWithPassword } from "@/server/auth";
import { hashPassword } from "@/server/crypto";
import { prisma } from "../helpers";

export const FIXTURE_PASSWORD = "test-passphrase";

export async function signInInviteRecipient(email: string, name = email) {
  const hash = await hashPassword(FIXTURE_PASSWORD);
  const credential = { passwordHash: hash, passwordSetAt: new Date() };
  await prisma.user.upsert({
    where: { email },
    create: { email, name, ...credential },
    update: credential,
  });
  const session = await loginWithPassword(email, FIXTURE_PASSWORD);
  if (!("sessionToken" in session)) throw new Error("Fixture sign-in failed");
  return session.sessionToken;
}
