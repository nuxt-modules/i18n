import { runCommand } from '@nuxt/cli'

// `nuxi _dev` cannot be given config overrides from the command line
await runCommand('_dev', [], { overrides: JSON.parse(process.env.NUXT_TEST_DEV_OVERRIDES) })
