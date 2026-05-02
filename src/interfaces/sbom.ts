/**
 * CycloneDX 1.4 SBOM Interfaces — industry standard for bill of materials.
 */

export interface CycloneDXHash {
  alg: 'SHA-1' | 'SHA-256' | 'SHA-512'
  content: string
}

export interface CycloneDXLicense {
  license: { id?: string; name?: string }
}

export interface CycloneDXComponent {
  type: 'library' | 'application' | 'framework'
  name: string
  version: string
  purl: string
  description?: string
  licenses?: CycloneDXLicense[]
  hashes?: CycloneDXHash[]
  supplier?: string
  scope?: 'required' | 'optional' | 'excluded'
  modified?: boolean
  'bom-ref'?: string
  externalReferences?: Array<{
    type: 'vcs' | 'issue-tracker' | 'website' | 'advisories' | 'bom' | 'mailing-list' | 'social' | 'chat' | 'documentation' | 'support' | 'distribution' | 'license' | 'build-meta' | 'build-system' | 'release-notes' | 'other'
    url: string
    comment?: string
  }>
}

export interface CycloneDXVulnerability {
  id: string
  source?: { name: string; url?: string }
  ratings?: Array<{ score: number; severity: string; method: string }>
  description: string
  recommendation: string
  affects: Array<{ ref: string }>
  analysis?: {
    state: 'resolved' | 'resolved_with_pedigree' | 'not_affected' | 'in_stock' | 'waiting_for_fix' | 'under_investigation'
    justification?: 'code_not_present' | 'code_not_reachable' | 'requires_configuration' | 'requires_specific_environment' | 'requires_no_public_ip' | 'protected_by_compiler' | 'protected_at_runtime' | 'protected_at_perimeter' | 'protected_by_mitigating_control'
    responses?: Array<'can_not_fix' | 'will_not_fix' | 'update' | 'rollback' | 'workaround_available'>
    detail?: string
  }
}

export interface CycloneDXBOM {
  bomFormat: 'CycloneDX'
  specVersion: '1.4'
  serialNumber: string
  version: number
  metadata: {
    timestamp: string
    tools: Array<{ vendor: string; name: string; version: string }>
    component: { type: 'application'; name: string; version?: string; 'bom-ref'?: string }
  }
  components: CycloneDXComponent[]
  vulnerabilities: CycloneDXVulnerability[]
  dependencies?: Array<{ ref: string; dependsOn: string[] }>
}
