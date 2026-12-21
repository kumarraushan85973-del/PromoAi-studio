process.env.NODE_ENV = 'test';
const { loadEnv } = await import('./src/config/env.js');
loadEnv();
const { portraitFilter, paletteFor } = await import('./src/ai/adapters/presenter-cpu.js');
const spec = { gender: 'female' as const, appearance: 'mid-30s', outfit: 'Navy blazer', background: 'Modern studio' };
console.log('PALETTE', JSON.stringify(paletteFor(spec)));
console.log(portraitFilter(spec));
