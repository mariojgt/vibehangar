import { create } from './editor.tsx'
import { go } from './store.ts'
import { Button, onPhone } from './ui.tsx'

/** The ways to get apps in here, for pages that have nothing to show without them. The one that works best on this device comes first. */
export function FirstSteps() {
  const ways = [
    <Button key="scan" look={onPhone() ? 'plain' : 'primary'} onClick={() => go('scan')}>Scan a folder</Button>,
    <Button key="accounts" look={onPhone() ? 'primary' : 'plain'} onClick={() => go('accounts')}>Connect an account</Button>,
  ]
  return <>{onPhone() ? ways.reverse() : ways}<Button onClick={() => create('app', {}, (id) => go(`apps/${id}`))}>Add app</Button></>
}
