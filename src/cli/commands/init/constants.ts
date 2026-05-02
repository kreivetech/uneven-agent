import * as path from 'path'
import type { LocalModelEntry } from './types.js'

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

export const LOCAL_MODEL_CATALOG: LocalModelEntry[] = [
  {
    id: 'llama-3.2-1b-q4',
    label: 'Llama 3.2 1B Q4',
    ram: '~1.5 GB',
    storage: '~700 MB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf',
        dest: '.uneven/models/llama-3.2-1b-q4.gguf',
        size: '~700 MB',
      },
      {
        url: 'https://huggingface.co/unsloth/Llama-3.2-1B-Instruct/resolve/main/tokenizer.json',
        dest: '.uneven/models/llama-3.2-1b-q4-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'qwen-2.5-1.5b-q8',
    label: 'Qwen 2.5 1.5B Q8',
    ram: '~3 GB',
    storage: '~1.6 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q8_0.gguf',
        dest: '.uneven/models/qwen-2.5-1.5b-q8.gguf',
        size: '~1.6 GB',
      },
      {
        url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/resolve/main/tokenizer.json',
        dest: '.uneven/models/qwen-2.5-1.5b-q8-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'deepseek-r1-1.5b-q8',
    label: 'DeepSeek-R1 Distill 1.5B Q8',
    ram: '~3 GB',
    storage: '~1.6 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-1.5B-Q8_0.gguf',
        dest: '.uneven/models/deepseek-r1-1.5b-q8.gguf',
        size: '~1.6 GB',
      },
      {
        url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B/resolve/main/tokenizer.json',
        dest: '.uneven/models/deepseek-r1-1.5b-q8-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'gemma-3-1b-q8',
    label: 'Gemma 3 1B Q8',
    ram: '~3.5 GB',
    storage: '~1.1 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q8_0.gguf',
        dest: '.uneven/models/gemma-3-1b-q8.gguf',
        size: '~1.1 GB',
      },
      {
        url: 'https://huggingface.co/google/gemma-3-1b-it/resolve/main/tokenizer.json',
        dest: '.uneven/models/gemma-3-1b-q8-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'smollm2-1.7b-q8',
    label: 'SmolLM2 1.7B Q8',
    ram: '~3 GB',
    storage: '~1.8 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/SmolLM2-1.7B-Instruct-GGUF/resolve/main/SmolLM2-1.7B-Instruct-Q8_0.gguf',
        dest: '.uneven/models/smollm2-1.7b-q8.gguf',
        size: '~1.8 GB',
      },
      {
        url: 'https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct/resolve/main/tokenizer.json',
        dest: '.uneven/models/smollm2-1.7b-q8-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'phi-4-mini-q4',
    label: 'Phi-4 Mini 3.8B Q4',
    ram: '~3.8 GB',
    storage: '~2.4 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/phi-4-mini-instruct-GGUF/resolve/main/phi-4-mini-instruct-Q4_K_M.gguf',
        dest: '.uneven/models/phi-4-mini-q4.gguf',
        size: '~2.4 GB',
      },
      {
        url: 'https://huggingface.co/microsoft/phi-4-mini-instruct/resolve/main/tokenizer.json',
        dest: '.uneven/models/phi-4-mini-q4-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
  {
    id: 'qwen-2.5-3b-q4',
    label: 'Qwen 2.5 3B Q4',
    ram: '~3.5 GB',
    storage: '~1.9 GB',
    files: [
      {
        url: 'https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/Qwen2.5-3B-Instruct-Q4_K_M.gguf',
        dest: '.uneven/models/qwen-2.5-3b-q4.gguf',
        size: '~1.9 GB',
      },
      {
        url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct/resolve/main/tokenizer.json',
        dest: '.uneven/models/qwen-2.5-3b-q4-tokenizer.json',
        size: '~1.7 MB',
      },
    ],
  },
]

export const DEFAULT_LOCAL_MODEL_ID = LOCAL_MODEL_CATALOG[0].id

export const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000
export const CUDA_PLATFORMS = ['linux-x64', 'win32-x64'] as const
export const CUDA_FLAG_FILE = path.join('.uneven', 'cuda-upgraded')
export const GITHUB_REPO = 'kreivesler/uneven'
