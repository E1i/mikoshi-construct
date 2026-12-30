import { runMain } from 'citty'
import { VERIFICATION_ROWS } from '../src/client-record.js'
import { createMain } from '../src/command-tree.js'
import { BOARD_BUS } from '../src/program.js'

void runMain(createMain(() => BOARD_BUS, {
  verifyClient: async ({ id }) => {
    const passed = id === 'passing-client'
    const rows = VERIFICATION_ROWS.map(row => ({ row, verdict: passed ? 'passed' as const : 'failed' as const, evidence: 'judged by the test' }))
    return { kind: 'judged', id, version: '1.0.0', passed, rows, file: 'verified-clients.json', clientSaid: null, kept: null }
  },
}))
