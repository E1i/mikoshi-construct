import { nodeRepositoryOf } from '../../core/repositories/node-repository.js'
import * as answer from '../../nodes/answer/answer-root.js'
import * as close from '../../nodes/close/close-root.js'
import * as launch from '../../nodes/launch/launch-root.js'
import * as merge from '../../nodes/merge/merge-root.js'
import * as review from '../../nodes/review/review-root.js'
import * as update from '../../nodes/update/update-root.js'
import * as witness from '../../nodes/witness/witness-root.js'

export class AnswerNode extends answer.AnswerNode {
  constructor(parts: ConstructorParameters<typeof answer.AnswerNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class CloseNode extends close.CloseNode {
  constructor(parts: ConstructorParameters<typeof close.CloseNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class LaunchNode extends launch.LaunchNode {
  constructor(parts: ConstructorParameters<typeof launch.LaunchNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class MergeNode extends merge.MergeNode {
  constructor(parts: ConstructorParameters<typeof merge.MergeNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class ReviewNode extends review.ReviewNode {
  constructor(parts: ConstructorParameters<typeof review.ReviewNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class UpdateNode extends update.UpdateNode {
  constructor(parts: ConstructorParameters<typeof update.UpdateNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}

export class WitnessNode extends witness.WitnessNode {
  constructor(parts: ConstructorParameters<typeof witness.WitnessNode>[0]) {
    super(parts, nodeRepositoryOf(parts.db))
  }
}
