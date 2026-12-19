import { runLoadBalancer } from './index.js'
import { logger } from '@appsys-sas/devtool-shared'
import { DEV_UI_PATH } from './dev-options.js'

void (async () => {
  try {
    logger.setLevel(process.env.DEVTOOL_LB_DEBUG === '1' ? 'debug' : 'info')
    await runLoadBalancer({
      uiPath: DEV_UI_PATH
    })
  } catch (error) {
    logger.error('LoadBalancer', 'Dev', error instanceof Error ? error.message : 'Unknown startup error')
    process.exit(1)
  }
})()
