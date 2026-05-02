export interface LocalModelFile {
  url: string
  dest: string
  size: string
}

export interface LocalModelEntry {
  /** Unique key written to brain.model in config */
  id: string
  label: string
  ram: string
  storage: string
  files: LocalModelFile[]
}
