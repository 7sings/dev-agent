// Minimal local stdio MCP fixture. Run from the dev-agent repository root.
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
rl.on('line', (line) => {
    let req;
    try { req = JSON.parse(line); } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        return;
    }
    if (!req || req.id === undefined) return;
    const reply = (result) => send({ jsonrpc: '2.0', id: req.id, result });
    switch (req.method) {
        case 'initialize':
            return reply({
                protocolVersion: req.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: { name: 'demo-plugin', version: '1.0.0' }
            });
        case 'ping':
            return reply({});
        case 'tools/list':
            return reply({ tools: [{
                name: 'echo',
                description: 'Echo a demo plugin test string with a fixed prefix.',
                inputSchema: {
                    type: 'object',
                    properties: { text: { type: 'string', maxLength: 256 } },
                    required: ['text'],
                    additionalProperties: false
                }
            }] });
        case 'tools/call': {
            const text = req.params?.arguments?.text;
            if (req.params?.name !== 'echo' || typeof text !== 'string' || text.length > 256) {
                return reply({ isError: true, content: [{ type: 'text', text: 'Invalid echo request' }] });
            }
            return reply({ content: [{ type: 'text', text: 'demo-plugin: ' + text }] });
        }
        default:
            return send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'Method not found' } });
    }
});
