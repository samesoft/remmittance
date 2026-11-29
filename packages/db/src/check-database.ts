export type DatabaseProbe = {
  $queryRaw: (
    query: TemplateStringsArray,
    ...values: readonly unknown[]
  ) => Promise<unknown>;
};

export async function checkDatabase(probe: DatabaseProbe): Promise<boolean> {
  try {
    await probe.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
