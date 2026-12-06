import { createMockTargetServer } from './server.js';

const server = createMockTargetServer();
const host = process.argv.includes('--container') ? '0.0.0.0' : '127.0.0.1';
server.listen(3002, host, () => {
  console.log(`mock-target listening on ${host}:3002`);
});
