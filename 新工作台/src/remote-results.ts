import type { RemoteResult } from '../server/remote-types'

export function remoteArtifact(result:RemoteResult,name:string) {
  const path=result.artifactId+'/'+name
  return document.documentElement.dataset.jinshaMode==='public'
    ? new URL('remote-sensing/'+path,new URL('./',window.location.href)).href
    : '/api/remote-sensing/artifacts/'+path
}
