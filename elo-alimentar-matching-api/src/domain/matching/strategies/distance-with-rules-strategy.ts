import { DEFAULT_MATCHING_CONFIG } from '../config'
import {
  distanceKm,
  meetsStorageRequirement,
  proximityScore,
  travelHours,
} from '../criteria'
import type {
  MatchableBatch,
  MatchableInstitution,
  MatchingConfig,
  MatchingStrategy,
  MatchResult,
} from '../types'

/**
 * Estratégia de controle (ablação): aplica só as regras eliminatórias de
 * refrigeração (RN01) e capacidade e ordena por distância, sem o
 * ranqueamento ponderado. Serve para separar o ganho das regras do ganho
 * dos pesos do multicritério.
 */
export class DistanceWithRulesStrategy implements MatchingStrategy {
  readonly name = 'Distância + regras'

  constructor(private config: MatchingConfig = DEFAULT_MATCHING_CONFIG) {}

  rank<I extends MatchableInstitution>(
    batch: MatchableBatch,
    institutions: I[],
  ): MatchResult<I>[] {
    return institutions
      .filter((institution) => meetsStorageRequirement(batch, institution))
      .filter((institution) => institution.availableCapacityKg >= batch.quantityKg)
      .map((institution) => {
        const distance = distanceKm(batch, institution)
        const proximity = proximityScore(distance, this.config)

        return {
          institution,
          score: proximity,
          distanceKm: distance,
          travelMinutes: travelHours(distance, this.config) * 60,
          criteria: { proximity, urgency: 0, need: 0, compatibility: 0 },
        }
      })
      .filter((result) => result.distanceKm <= this.config.maxRadiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm)
  }
}
