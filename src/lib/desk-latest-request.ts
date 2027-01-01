// Each new request supersedes every earlier request, including its cleanup.
export function createDeskRequestGate() {
  let sequence = 0;
  return {
    begin() {
      const current = ++sequence;
      return () => sequence === current;
    },
    invalidate() { sequence++; },
  };
}

export async function runLatestDeskRequest<T>(
  gate: ReturnType<typeof createDeskRequestGate>,
  fetchData: () => Promise<T>,
  handlers: {
    start: () => void;
    success: (data: T) => void;
    error: (error: unknown) => void;
    finish: () => void;
  },
) {
  const isCurrent = gate.begin();
  handlers.start();
  try {
    const data = await fetchData();
    if (isCurrent()) handlers.success(data);
  } catch (error) {
    if (isCurrent()) handlers.error(error);
  } finally {
    if (isCurrent()) handlers.finish();
  }
}
