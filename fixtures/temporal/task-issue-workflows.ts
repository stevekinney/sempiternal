export async function probeWorkflow(): Promise<never> {
  throw new Error('Fixture Workflow Task failure');
}
