// writes core/src/abi.js and core/src/bytecode.js from the compiled contracts
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url).pathname;
const art = (f, n) => JSON.parse(readFileSync(`${root}contracts/out/${f}.sol/${n}.json`, 'utf8'));
const rb = art('Readback', 'Readback'), v = art('Vault', 'Vault'), dry = art('DryRun', 'DryRun');
writeFileSync(`${root}core/src/abi.js`, `// made by scripts/abi.mjs\nexport const readbackAbi = ${JSON.stringify(rb.abi)};\nexport const vaultAbi = ${JSON.stringify(v.abi)};\n`);
writeFileSync(`${root}contracts/readback.bin.json`, JSON.stringify({ readback: rb.bytecode.object, dryRun: dry.deployedBytecode.object, dryRunAbi: dry.abi }));
const refs = (a) => Object.values(a.deployedBytecode.immutableReferences || {}).flat().sort((x, y) => x.start - y.start);
writeFileSync(`${root}contracts/readback.code.json`, JSON.stringify({ readback: { code: rb.deployedBytecode.object, refs: refs(rb) }, vault: { code: v.deployedBytecode.object, refs: refs(v) } }));
console.log('abi and bytecode written', rb.bytecode.object.length / 2 - 1, 'bytes');
