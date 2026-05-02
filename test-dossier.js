import { getAttackerDossier } from './dist/infrastructure/utils/dossier.js'

async function run() {
  console.log("Gathering dossier...")
  const dossier = await getAttackerDossier()
  console.log(JSON.stringify(dossier, null, 2))
}
run()
