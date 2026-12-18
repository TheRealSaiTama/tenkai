import type {
  ComboFsmState,
  GestureTunerConfig,
  HandEffect,
  PerHandClass,
  TwoHandClass,
  VfxState,
} from '../engine/types'

export const DEFAULT_TUNER_CONFIG: GestureTunerConfig = {
  holdMs: 380,
  graceMs: 100,
  cooldownMs: 1800,
  minVoteRatio: 0.82,
  maxMeanDistance: 0.18,
  mergeRadius: 0.14,
  sealStepWindowMs: 3200,
  twoSealMode: false,
}

export interface StateMachineInput {
  nowMs: number
  twoHandClass: TwoHandClass
  leftHandClass: PerHandClass
  rightHandClass: PerHandClass
  leftVisible: boolean
  rightVisible: boolean
  palmDistance: number | null
}

export interface StateMachineOutput {
  vfxState: VfxState
  activeDomain: 'NONE' | 'DOMAIN_VOID' | 'DOMAIN_SHRINE'
  leftEffect: HandEffect
  rightEffect: HandEffect
  comboState: ComboFsmState
  crowHidden: boolean
  crowComboTriggered: boolean
  hollowPurpleFlash: boolean
  hollowPurpleMergeTriggered: boolean
}

const ORB_RELEASE_GRACE_MS = 250
const SEAL_CONFIRM_MS = 50
const SEAL_CANDIDATE_GRACE_MS = 110
const TRIGGERED_DISPLAY_MS = 900
const HOLLOW_PURPLE_FLASH_MS = 2900

export class GestureStateMachine {
  private config: GestureTunerConfig = { ...DEFAULT_TUNER_CONFIG }

  private activeDomain: 'NONE' | 'DOMAIN_VOID' | 'DOMAIN_SHRINE' = 'NONE'
  private domainCandidate: 'domain_void' | 'domain_shrine' | null = null
  private domainHoldStartMs = 0
  private domainLastSeenMs = 0
  private domainCooldownUntilMs = 0
  private domainFiredForHold = false

  private leftClassifierEffect: HandEffect = 'NONE'
  private leftLastSeenMs = 0
  private rightClassifierEffect: HandEffect = 'NONE'
  private rightLastSeenMs = 0

  private keyBlueOverride = false
  private keyRedOverride = false

  private hollowPurpleActiveUntilMs = 0
  private hollowPurpleCooldownUntilMs = 0

  private comboState: ComboFsmState = 'IDLE'
  private comboLastStepMs = 0
  private sealCandidate: 'seal_a' | 'seal_b' | 'seal_c' | null = null
  private sealCandidateStartMs = 0
  private sealCandidateLastSeenMs = 0
  private crowHidden = false
  private crowComboTriggeredThisFrame = false

  getConfig(): GestureTunerConfig {
    return { ...this.config }
  }

  setConfig(partial: Partial<GestureTunerConfig>): GestureTunerConfig {
    this.config = {
      ...this.config,
      ...partial,
    }
    return this.getConfig()
  }

  setDomainOverride(domain: 'DOMAIN_VOID' | 'DOMAIN_SHRINE'): void {
    this.activeDomain = this.activeDomain === domain ? 'NONE' : domain
  }

  toggleBlueOverride(): void {
    this.keyBlueOverride = !this.keyBlueOverride
  }

  toggleRedOverride(): void {
    this.keyRedOverride = !this.keyRedOverride
  }

  triggerHollowPurpleBurst(nowMs = performance.now()): void {
    this.hollowPurpleActiveUntilMs = nowMs + HOLLOW_PURPLE_FLASH_MS
    this.hollowPurpleCooldownUntilMs = nowMs + this.config.cooldownMs
  }

  toggleCrowVanish(): void {
    this.crowHidden = !this.crowHidden
  }

  reset(): void {
    this.activeDomain = 'NONE'
    this.domainCandidate = null
    this.domainHoldStartMs = 0
    this.domainLastSeenMs = 0
    this.domainCooldownUntilMs = 0
    this.domainFiredForHold = false
    this.leftClassifierEffect = 'NONE'
    this.leftLastSeenMs = 0
    this.rightClassifierEffect = 'NONE'
    this.rightLastSeenMs = 0
    this.keyBlueOverride = false
    this.keyRedOverride = false
    this.hollowPurpleActiveUntilMs = 0
    this.hollowPurpleCooldownUntilMs = 0
    this.comboState = 'IDLE'
    this.comboLastStepMs = 0
    this.sealCandidate = null
    this.sealCandidateStartMs = 0
    this.sealCandidateLastSeenMs = 0
    this.crowHidden = false
    this.crowComboTriggeredThisFrame = false
  }

  update(input: StateMachineInput): StateMachineOutput {
    const { nowMs, twoHandClass, leftHandClass, rightHandClass, leftVisible, rightVisible, palmDistance } =
      input

    this.crowComboTriggeredThisFrame = false
    this.updateDomainDebouncer(nowMs, twoHandClass)
    this.updatePerHandOrbs(nowMs, leftHandClass, rightHandClass, leftVisible, rightVisible)
    this.updateComboFsm(nowMs, twoHandClass)

    const leftEffect = this.resolveSlotEffect('left')
    const rightEffect = this.resolveSlotEffect('right')

    const hasOppositeOrbs =
      (leftEffect === 'BLUE' && rightEffect === 'RED') ||
      (leftEffect === 'RED' && rightEffect === 'BLUE')

    let hollowPurpleMergeTriggered = false
    if (
      hasOppositeOrbs &&
      palmDistance !== null &&
      palmDistance < this.config.mergeRadius &&
      nowMs >= this.hollowPurpleCooldownUntilMs
    ) {
      hollowPurpleMergeTriggered = true
      this.hollowPurpleActiveUntilMs = nowMs + HOLLOW_PURPLE_FLASH_MS
      this.hollowPurpleCooldownUntilMs = nowMs + this.config.cooldownMs
      this.keyBlueOverride = false
      this.keyRedOverride = false
    }

    const hollowPurpleFlash = nowMs < this.hollowPurpleActiveUntilMs

    let vfxState: VfxState = 'IDLE'
    if (hollowPurpleFlash) {
      vfxState = 'HOLLOW_PURPLE'
    } else if (this.crowHidden) {
      vfxState = 'CROW_VANISH'
    } else if (this.activeDomain !== 'NONE') {
      vfxState = this.activeDomain
    } else if (leftEffect === 'BLUE' || rightEffect === 'BLUE') {
      vfxState = 'LAPSE_BLUE'
    } else if (leftEffect === 'RED' || rightEffect === 'RED') {
      vfxState = 'REVERSAL_RED'
    }

    return {
      vfxState,
      activeDomain: this.activeDomain,
      leftEffect,
      rightEffect,
      comboState: this.comboState,
      crowHidden: this.crowHidden,
      crowComboTriggered: this.crowComboTriggeredThisFrame,
      hollowPurpleFlash,
      hollowPurpleMergeTriggered,
    }
  }

  private updateDomainDebouncer(nowMs: number, twoHandClass: TwoHandClass): void {
    if (twoHandClass === 'domain_void' || twoHandClass === 'domain_shrine') {
      if (this.domainCandidate !== twoHandClass) {
        this.domainCandidate = twoHandClass
        this.domainHoldStartMs = nowMs
        this.domainLastSeenMs = nowMs
        this.domainFiredForHold = false
        return
      }

      this.domainLastSeenMs = nowMs
      if (
        !this.domainFiredForHold &&
        nowMs - this.domainHoldStartMs >= this.config.holdMs &&
        nowMs >= this.domainCooldownUntilMs
      ) {
        const target = twoHandClass === 'domain_void' ? 'DOMAIN_VOID' : 'DOMAIN_SHRINE'
        this.activeDomain = this.activeDomain === target ? 'NONE' : target
        this.domainCooldownUntilMs = nowMs + this.config.cooldownMs
        this.domainFiredForHold = true
      }
      return
    }

    if (this.domainCandidate !== null && nowMs - this.domainLastSeenMs > this.config.graceMs) {
      this.domainCandidate = null
      this.domainFiredForHold = false
    }
  }

  private updatePerHandOrbs(
    nowMs: number,
    leftHandClass: PerHandClass,
    rightHandClass: PerHandClass,
    leftVisible: boolean,
    rightVisible: boolean,
  ): void {
    if (leftVisible && leftHandClass === 'lapse_blue') {
      this.leftClassifierEffect = 'BLUE'
      this.leftLastSeenMs = nowMs
    } else if (leftVisible && leftHandClass === 'reversal_red') {
      this.leftClassifierEffect = 'RED'
      this.leftLastSeenMs = nowMs
    } else if (nowMs - this.leftLastSeenMs > ORB_RELEASE_GRACE_MS) {
      this.leftClassifierEffect = 'NONE'
    }

    if (rightVisible && rightHandClass === 'lapse_blue') {
      this.rightClassifierEffect = 'BLUE'
      this.rightLastSeenMs = nowMs
    } else if (rightVisible && rightHandClass === 'reversal_red') {
      this.rightClassifierEffect = 'RED'
      this.rightLastSeenMs = nowMs
    } else if (nowMs - this.rightLastSeenMs > ORB_RELEASE_GRACE_MS) {
      this.rightClassifierEffect = 'NONE'
    }
  }

  private resolveSlotEffect(slot: 'left' | 'right'): HandEffect {
    if (slot === 'left') {
      if (this.leftClassifierEffect !== 'NONE') {
        return this.leftClassifierEffect
      }
      if (this.keyBlueOverride) {
        return 'BLUE'
      }
      return 'NONE'
    }

    if (this.rightClassifierEffect !== 'NONE') {
      return this.rightClassifierEffect
    }
    if (this.keyRedOverride) {
      return 'RED'
    }
    return 'NONE'
  }

  private updateComboFsm(nowMs: number, twoHandClass: TwoHandClass): void {
    if (this.comboState === 'TRIGGERED') {
      if (nowMs - this.comboLastStepMs > TRIGGERED_DISPLAY_MS) {
        this.comboState = 'IDLE'
      }
    } else if (
      this.comboState !== 'IDLE' &&
      nowMs - this.comboLastStepMs > this.config.sealStepWindowMs
    ) {
      this.comboState = 'IDLE'
    }

    const rawSeal =
      twoHandClass === 'seal_a' || twoHandClass === 'seal_b' || twoHandClass === 'seal_c'
        ? twoHandClass
        : null

    if (!rawSeal) {
      if (
        this.sealCandidate !== null &&
        nowMs - this.sealCandidateLastSeenMs > SEAL_CANDIDATE_GRACE_MS
      ) {
        this.sealCandidate = null
      }
      return
    }

    this.sealCandidateLastSeenMs = nowMs

    if (this.sealCandidate !== rawSeal) {
      this.sealCandidate = rawSeal
      this.sealCandidateStartMs = nowMs
      return
    }

    if (nowMs - this.sealCandidateStartMs < SEAL_CONFIRM_MS) {
      return
    }

    if (
      (this.comboState === 'SEAL_A' && rawSeal === 'seal_a') ||
      (this.comboState === 'SEAL_B' && rawSeal === 'seal_b') ||
      (this.comboState === 'SEAL_C' && rawSeal === 'seal_c')
    ) {
      this.comboLastStepMs = nowMs
      return
    }

    if (this.comboState === 'IDLE' && rawSeal === 'seal_a') {
      this.comboState = 'SEAL_A'
      this.comboLastStepMs = nowMs
      return
    }

    if (this.comboState === 'SEAL_A' && rawSeal === 'seal_b') {
      if (this.config.twoSealMode) {
        this.comboState = 'TRIGGERED'
        this.comboLastStepMs = nowMs
        this.crowHidden = !this.crowHidden
        this.crowComboTriggeredThisFrame = true
      } else {
        this.comboState = 'SEAL_B'
        this.comboLastStepMs = nowMs
      }
      return
    }

    if (this.comboState === 'SEAL_B' && rawSeal === 'seal_c' && !this.config.twoSealMode) {
      this.comboState = 'TRIGGERED'
      this.comboLastStepMs = nowMs
      this.crowHidden = !this.crowHidden
      this.crowComboTriggeredThisFrame = true
    }
  }
}
