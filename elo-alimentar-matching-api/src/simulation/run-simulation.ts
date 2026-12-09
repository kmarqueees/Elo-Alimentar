import {
  CompareStrategiesUseCase,
  compareTimeToPickup,
} from '@/application/evaluation/compare-strategies'
import { toMatchCandidate } from '@/domain/matching/match-candidate'
import { DistanceOnlyStrategy } from '@/domain/matching/strategies/distance-only-strategy'
import { DistanceWithRulesStrategy } from '@/domain/matching/strategies/distance-with-rules-strategy'
import { MultiCriteriaStrategy } from '@/domain/matching/strategies/multi-criteria-strategy'
import { InMemoryFoodBatchesRepository } from '@/infra/database/in-memory/in-memory-food-batches-repository'
import { InMemoryInstitutionsRepository } from '@/infra/database/in-memory/in-memory-institutions-repository'
import {
  SCENARIO_NOW,
  TOTAL_BATCHES,
  TOTAL_INSTITUTIONS,
  batchFromScenario,
  generateScenario,
  institutionFromScenario,
} from './scenario'

const distanceOnly = new DistanceOnlyStrategy()
const distanceWithRules = new DistanceWithRulesStrategy()
const multiCriteria = new MultiCriteriaStrategy()
const STRATEGIES = [distanceOnly, distanceWithRules, multiCriteria]

/** Pares comparados: [referência, desafiante]. */
const PAIRS: [string, string][] = [
  [distanceOnly.name, multiCriteria.name],
  [distanceOnly.name, distanceWithRules.name],
  [distanceWithRules.name, multiCriteria.name],
]

async function runScenario(seed: number) {
  const { institutions, batches } = generateScenario(seed)
  const batchesRepository = new InMemoryFoodBatchesRepository()
  const institutionsRepository = new InMemoryInstitutionsRepository()

  for (const institution of institutions) {
    await institutionsRepository.create(institutionFromScenario(institution))
  }

  for (const batch of batches) {
    await batchesRepository.create(batchFromScenario(batch))
  }

  const result = await new CompareStrategiesUseCase(
    batchesRepository,
    institutionsRepository,
    STRATEGIES,
  ).execute({ now: SCENARIO_NOW })

  const pairs = PAIRS.map(([baseline, challenger]) => ({
    label: `${challenger} × ${baseline}`,
    ...compareTimeToPickup(result.perBatch, baseline, challenger),
  }))

  // Em quantos lotes os pesos mudaram a 1ª indicação em relação a "distância + regras".
  const candidates = (await institutionsRepository.findManyValidated()).map((institution) =>
    toMatchCandidate(institution, SCENARIO_NOW),
  )
  const queue = await batchesRepository.findManyInOfferQueue()
  const differentFirstChoice = queue.filter((batch) => {
    const rules = distanceWithRules.rank(batch, candidates)[0]?.institution.id
    const multi = multiCriteria.rank(batch, candidates, SCENARIO_NOW)[0]?.institution.id

    return rules !== multi
  }).length

  return {
    summaries: result.summaries,
    pairs,
    differentFirstChoiceRate: queue.length === 0 ? 0 : differentFirstChoice / queue.length,
  }
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`
const min = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)} min`)
const reduction = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`)
const line = () => console.log('='.repeat(72))

async function main() {
  const main = await runScenario(42)

  line()
  console.log(
    `CENÁRIO PRINCIPAL — ${TOTAL_BATCHES} lotes, ${TOTAL_INSTITUTIONS} instituições (2 com refrigeração), semente 42`,
  )
  line()

  for (const s of main.summaries) {
    console.log(`\n${s.strategy}`)
    console.log(`  Lotes aproveitados:        ${s.collectedBatches}/${s.totalBatches} (${pct(s.collectionRate)})`)
    console.log(`  1ª indicação era viável:   ${pct(s.firstChoiceViableRate)}`)
    console.log(`  Tentativas por lote:       ${s.averageAttempts?.toFixed(2) ?? '—'}`)
    console.log(`  Tempo médio até retirada:  ${min(s.averageMinutesToPickup)}`)
  }

  console.log('\nRedução do tempo até a retirada (só lotes retirados pelas duas estratégias do par):')
  for (const p of main.pairs) {
    console.log(`  ${p.label.padEnd(42)} ${reduction(p.timeReductionPercent).padStart(7)}  (n=${p.commonCollectedBatches})`)
  }
  console.log(`\n1ª indicação do multicritério ≠ da "distância + regras": ${pct(main.differentFirstChoiceRate)} dos lotes`)

  const RUNS = 500
  const totals = STRATEGIES.map(() => ({ rate: 0, viable: 0, attempts: 0, attemptsRuns: 0 }))
  const pairReductions = PAIRS.map(() => [] as number[])
  let differentFirstChoice = 0

  for (let seed = 1; seed <= RUNS; seed++) {
    const r = await runScenario(seed)

    r.summaries.forEach((s, i) => {
      totals[i]!.rate += s.collectionRate
      totals[i]!.viable += s.firstChoiceViableRate

      if (s.averageAttempts !== null) {
        totals[i]!.attempts += s.averageAttempts
        totals[i]!.attemptsRuns += 1
      }
    })

    r.pairs.forEach((p, i) => {
      if (p.timeReductionPercent !== null) {
        pairReductions[i]!.push(p.timeReductionPercent)
      }
    })

    differentFirstChoice += r.differentFirstChoiceRate
  }

  console.log('\n')
  line()
  console.log(`REPETIÇÃO — ${RUNS} cenários aleatórios (sementes 1 a ${RUNS}), mesmas premissas`)
  line()

  STRATEGIES.forEach((strategy, i) => {
    const t = totals[i]!
    console.log(
      `${strategy.name.padEnd(20)} aproveitamento médio ${pct(t.rate / RUNS)}, ` +
        `1ª indicação viável ${pct(t.viable / RUNS)}, ` +
        `tentativas ${(t.attempts / (t.attemptsRuns || 1)).toFixed(2)}`,
    )
  })

  console.log('\nRedução média do tempo até a retirada:')
  PAIRS.forEach(([baseline, challenger], i) => {
    const values = pairReductions[i]!
    const mean = values.reduce((s, v) => s + v, 0) / (values.length || 1)
    console.log(
      `  ${`${challenger} × ${baseline}`.padEnd(42)} ${reduction(mean).padStart(7)}  (em ${values.length}/${RUNS} cenários)`,
    )
  })

  console.log(`\n1ª indicação do multicritério ≠ da "distância + regras": ${pct(differentFirstChoice / RUNS)} dos lotes, em média`)
  console.log('\nObs.: dados sintéticos e tempo modelado (timeout de 30 min por tentativa inviável).')
}

main()
