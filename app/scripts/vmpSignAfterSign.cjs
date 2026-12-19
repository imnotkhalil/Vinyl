const { existsSync } = require('fs')
const { join } = require('path')
const { homedir } = require('os')
const { spawnSync } = require('child_process')

/**
 * electron-builder `afterSign` hook:
 * Automatically signs the unpacked Electron app directory with castLabs EVS VMP
 * (`evs-vmp -n sign-pkg <appOutDir>`) so Google Widevine CDM passes Apple Music
 * and Spotify production Verified Media Path checks on Windows/macOS.
 */
exports.default = async function afterSign(context) {
  const { appOutDir, electronPlatformName } = context
  if (electronPlatformName !== 'win32' && electronPlatformName !== 'darwin') return
  if (process.env.VINYL_ENABLE_VMP !== '1') {
    console.log('[VMP] Skipped (Apple Music uses native WebView2 companion; set VINYL_ENABLE_VMP=1 to run EVS VMP signing).')
    return
  }

  const evsBin = join(
    homedir(),
    '.local',
    'bin',
    process.platform === 'win32' ? 'evs-vmp.exe' : 'evs-vmp'
  )
  const cmd = existsSync(evsBin) ? evsBin : 'evs-vmp'

  console.log(`[VMP] Signing package with castLabs EVS: ${appOutDir}`)
  const res = spawnSync(cmd, ['-n', 'sign-pkg', appOutDir], {
    stdio: 'inherit',
    windowsHide: true
  })

  if (res.error) {
    console.warn(`[VMP] Skipped (evs-vmp not available): ${res.error.message}`)
    return
  }
  if (res.status !== 0) {
    console.warn(
      `[VMP] evs-vmp exited with code ${res.status}. Run "evs-account signup" or "evs-account reauth" in a terminal to enable Widevine VMP signing.`
    )
  } else {
    console.log('[VMP] Successfully generated production Widevine VMP signatures (.sig).')
  }
}
