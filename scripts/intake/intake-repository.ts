import type { EventType, PayloadKey } from '../core/events/events.js'
import type { BusContract, BusOpenOwnerWait, BusWaitLift } from '../core/ports/bus-contract.js'
import type { AdmissionField, AdmittedText, HeldCards, IntakeBusFile, IntakeRepository, IntakeSlice, IntakeWritePort } from './bus-intake.js'
import { existsSync } from 'node:fs'
import { textSha } from '../../src/card/text-sha.js'
import { admittedBodyText, appendCardEvent, archivedCardStates, fileOfTheBus, laid } from '../core/card/card-bodies.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_PLANNED, CARD_UNPLANNED, NUMBERS_FOREIGN, OWNER_WAIT_OPENED, PLAN_CLOSED, PLAN_OPENED, PR_OPENED, WITNESS_RECORDED } from '../core/events/events.js'
import { archivePathOf } from '../core/layout/bus-path.js'
import { intakeWritesOf } from './bus-intake.js'

export type { IntakeBusFile, IntakeRepository, IntakeWrites, OpenedIntake, OpenIntake } from './bus-intake.js'
export { intakeOpenedBy, intakeWritesOf } from './bus-intake.js'

type BusConnection = Parameters<BusContract['appendEvent']>[0]

const ADMISSION_FIELDS = ['card', 'bodySha', 'confirmation', 'source', 'corrections'] as const satisfies readonly AdmissionField[]

export interface IntakeSlices {
  where: (filter: { card?: number | 'any', pr?: 'any', actor?: string, legacy?: boolean }) => IntakeSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'last') => IntakeSlice<K>[]
}

export interface IntakePort extends BusContract, IntakeWritePort<BusConnection> {
  slicesOf: (db: BusConnection) => IntakeSlices
  cardsOf: (db: BusConnection) => HeldCards
  cardIdsInEvents: (db: BusConnection) => readonly number[]
  ownerWaits: { openOwnerWait: BusOpenOwnerWait, ownerAnswerLift: BusWaitLift }
}

function latestTexts(bus: BusContract, db: BusConnection): AdmittedText[] {
  const latest = new Map(bus.events(db, { types: [CARD_ADMITTED] }).flatMap(({ card_id: id, data }) => {
    const { card, text } = data ?? {}
    return id !== null && typeof card === 'string' && typeof text === 'string' && data?.textSha === textSha(text) ? [[id, { id, card, text }]] : []
  }))
  return [...latest.values()]
}

function withTheArchive<T>(bus: BusContract, db: BusConnection, none: T, read: (archive: BusConnection, states: ReadonlyMap<number, string>) => T): T {
  const busFile = fileOfTheBus(db)
  const file = archivePathOf(busFile)
  if (busFile === '' || !existsSync(file))
    return none
  const archive = bus.openReadOnly(file)
  try {
    return read(archive, archivedCardStates(archive))
  }
  finally {
    archive.close()
  }
}

function plannedRelease(slices: IntakeSlices, cardId: number): unknown {
  const ofCard = slices.where({ card: cardId })
  const planned = ofCard.slice(CARD_PLANNED, ['release'], 'last')[0]
  const unplanned = ofCard.slice(CARD_UNPLANNED, [], 'last')[0]
  return planned !== undefined && planned.id > (unplanned?.id ?? 0) ? planned.fields.release ?? null : null
}

export function intakeRepositoryOf(db: BusConnection, port: IntakePort): IntakeRepository {
  const slices = (): IntakeSlices => port.slicesOf(db)
  return {
    ...intakeWritesOf(db, port),
    appendCard: (actor, event) => appendCardEvent(port, db, actor, laid(db, event)),
    witnessesRecorded: query => port.events(db, { ...query, types: [WITNESS_RECORDED] }),
    admissionsBy: actor => slices().where({ card: 'any', actor }).slice(CARD_ADMITTED, ADMISSION_FIELDS),
    hasAnAdmission: card => slices().where({ card, legacy: true }).slice(CARD_ADMITTED, [], 'last').length > 0,
    admittedText: cardId => admittedBodyText(port, db, cardId),
    latestTexts: () => latestTexts(port, db),
    archivedTexts: () => withTheArchive(port, db, [], (archive, states) => latestTexts(port, archive).map(admitted => ({ ...admitted, state: states.get(admitted.id) ?? null }))),
    archivedCards: () => withTheArchive(port, db, [], (_, states) => [...states.keys()]),
    foreignNumbers: () => new Set(slices().slice(NUMBERS_FOREIGN, ['ids']).flatMap(({ fields }) => Array.isArray(fields.ids) ? fields.ids as number[] : [])),
    planOpened: release => slices().slice(PLAN_OPENED, ['id']).some(({ fields }) => fields.id === release),
    planClosed: release => slices().slice(PLAN_CLOSED, ['plan']).some(({ fields }) => fields.plan === release),
    plannedRelease: cardId => plannedRelease(slices(), cardId),
    cardsWithTheirLines: () => port.cardsOf(db).cardsWithTheirLines(),
    cardIdsInEvents: () => port.cardIdsInEvents(db),
    calibrations: () => slices().slice(CARD_CLOSED, ['calibration']).map(({ fields }) => fields.calibration),
    latestPr: () => slices().where({ pr: 'any' }).slice(PR_OPENED, [], 'last')[0]?.pr ?? 0,
    alarmsBy: actor => slices().where({ actor }).slice(BOARD_ALARM, ['reason', 'ref']).map(({ fields }) => fields),
    waitsOpenedBy: actor => slices().where({ actor }).slice(OWNER_WAIT_OPENED, ['id', 'text']).map(({ fields }) => fields),
    openChoiceWait: (ts, actor, ask) => port.ownerWaits.openOwnerWait(db, ts, actor, { ...ask, lift: port.ownerWaits.ownerAnswerLift }),
  }
}

export function intakeBusFileOf(port: IntakePort, busPath: string): IntakeBusFile {
  return {
    read: (absent, read) => {
      if (!existsSync(busPath))
        return absent
      const db = port.openReadOnly(busPath)
      try {
        return read(intakeRepositoryOf(db, port))
      }
      finally {
        db.close()
      }
    },
  }
}
