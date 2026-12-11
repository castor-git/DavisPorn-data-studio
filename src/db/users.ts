import {db, withTransientDbRetry} from './index.ts';
import {users} from './schema.ts';

export async function getOrCreateUser(uid: string, email: string) {
  try {
    return await withTransientDbRetry(
      async () => {
        const result = await db
          .insert(users)
          .values({
            uid,
            email,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email,
            },
          })
          .returning();

        return result[0];
      },
      {maxAttempts: 4, baseDelayMs: 600},
    );
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Operacja na bazie danych nie powiodła się. Spróbuj ponownie.', {cause: error});
  }
}
