import * as path from 'path'

export const EMBEDDING_FILES = [
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/model.safetensors',
    dest: '.uneven/models/embeddings/model.safetensors',
    size: '~90 MB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/tokenizer.json',
    dest: '.uneven/models/embeddings/tokenizer.json',
    size: '~700 KB',
  },
  {
    url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/config.json',
    dest: '.uneven/models/embeddings/config.json',
    size: '~1 KB',
  },
]

export const LLAMA_FILES = [
  {
    url: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q8_0.gguf',
    dest: '.uneven/models/llama-3.2-1b-q8.gguf',
    size: '~1.4 GB',
  },
  {
    url: 'https://huggingface.co/unsloth/Llama-3.2-1B-Instruct/resolve/main/tokenizer.json',
    dest: '.uneven/models/llama-3.2-1b-q8-tokenizer.json',
    size: '~1.7 MB',
  },
]

export const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000
export const CUDA_PLATFORMS = ['linux-x64', 'win32-x64'] as const
export const CUDA_FLAG_FILE = path.join('.uneven', 'cuda-upgraded')
export const GITHUB_REPO = 'kreivesler/uneven'
