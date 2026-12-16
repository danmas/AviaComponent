// СГЕНЕРИРОВАНО. Не редактировать руками: npm run api-client
// Источник: api/openapi.json, а он — из фактических ответов сервера.
/** Схема `SessionResponse` из openapi.json. */
export type SessionResponse = {
  readonly apiVersion: string;
  readonly id: string;
  readonly seed: number;
  readonly level: string;
  readonly overlay: string;
  readonly horizonShifts: number;
  readonly currentShift: number;
  readonly decisions: readonly {
    readonly type: string;
    readonly batchId?: string;
    readonly rank?: number;
    readonly appliedAt: number;
    readonly orderId?: string;
  }[];
  readonly createdAt: string;
  readonly replayable: boolean;
  readonly summary: {
    readonly layer: string;
    readonly shift: number;
    readonly metrics: {
      readonly portfolio: {
        readonly id: string;
        readonly value: {
          readonly openCount: number;
          readonly remainderNormHours: number;
          readonly ordersWithoutNorm: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly overload: {
        readonly id: string;
        readonly value: {
          readonly areas: readonly {
            readonly areaId: string;
            readonly areaName: string;
            readonly load: number;
            readonly overloaded: boolean;
            readonly queueUnit: string;
            readonly queueAmount: number;
            readonly problem: string;
          }[];
          readonly overloadedCount: number;
          readonly queueByUnit: readonly {
            readonly unit: string;
            readonly amount: number;
          }[];
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly acceptedShift: {
        readonly id: string;
        readonly value: {
          readonly normHours: number;
          readonly masterCloses: number;
          readonly workerCloses: number;
          readonly duplicateFacts: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly scheduleRisk: {
        readonly id: string;
        readonly value: {
          readonly overdue: number;
          readonly onTime: number;
          readonly unevaluated: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
    };
    readonly reliability: readonly {
      readonly id: string;
      readonly coverage: number;
    }[];
    readonly areas: readonly {
      readonly areaId: string;
      readonly areaName: string;
      readonly capacity: {
        readonly kind: string;
        readonly amount: number;
      };
      readonly plan: {
        readonly kind: string;
        readonly amount: number;
      };
      readonly queue: {
        readonly kind: string;
        readonly amount: number;
      };
    }[];
    readonly preparation: readonly {
      readonly orderId: string;
      readonly stage: string;
      readonly label: string;
    }[];
  };
  readonly decisionJournal: readonly {
    readonly at: number;
    readonly kind: string;
    readonly subject: string;
    readonly action: string;
    readonly basisMetric: string;
    readonly basisValue: string;
    readonly coverage: number;
    readonly consequence: string;
  }[];
  readonly minutesPerSecond: number;
  readonly market: boolean;
  readonly marketRhythm: string;
};

/** Схема `AdvanceResponse` из openapi.json. */
export type AdvanceResponse = {
  readonly apiVersion: string;
  readonly currentShift: number;
  readonly summary: {
    readonly layer: string;
    readonly shift: number;
    readonly metrics: {
      readonly portfolio: {
        readonly id: string;
        readonly value: {
          readonly openCount: number;
          readonly remainderNormHours: number;
          readonly ordersWithoutNorm: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly overload: {
        readonly id: string;
        readonly value: {
          readonly areas: readonly {
            readonly areaId: string;
            readonly areaName: string;
            readonly load: number;
            readonly overloaded: boolean;
            readonly queueUnit: string;
            readonly queueAmount: number;
            readonly problem: string;
          }[];
          readonly overloadedCount: number;
          readonly queueByUnit: readonly {
            readonly unit: string;
            readonly amount: number;
          }[];
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly acceptedShift: {
        readonly id: string;
        readonly value: {
          readonly normHours: number;
          readonly masterCloses: number;
          readonly workerCloses: number;
          readonly duplicateFacts: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
      readonly scheduleRisk: {
        readonly id: string;
        readonly value: {
          readonly overdue: number;
          readonly onTime: number;
          readonly unevaluated: number;
        };
        readonly coverage: number;
        readonly reads: readonly string[];
      };
    };
    readonly reliability: readonly {
      readonly id: string;
      readonly coverage: number;
    }[];
    readonly areas: readonly {
      readonly areaId: string;
      readonly areaName: string;
      readonly capacity: {
        readonly kind: string;
        readonly amount: number;
      };
      readonly plan: {
        readonly kind: string;
        readonly amount: number;
      };
      readonly queue: {
        readonly kind: string;
        readonly amount: number;
      };
    }[];
    readonly preparation: readonly {
      readonly orderId: string;
      readonly stage: string;
      readonly label: string;
    }[];
  };
  readonly events: readonly {
    readonly at: number;
    readonly type: string;
    readonly payload: {
      readonly shift: number;
      readonly summary?: {
        readonly layer: string;
        readonly shift: number;
        readonly metrics: {
          readonly portfolio: {
            readonly id: string;
            readonly value: {
              readonly openCount: number;
              readonly remainderNormHours: number;
              readonly ordersWithoutNorm: number;
            };
            readonly coverage: number;
            readonly reads: readonly string[];
          };
          readonly overload: {
            readonly id: string;
            readonly value: {
              readonly areas: readonly {
                readonly areaId: string;
                readonly areaName: string;
                readonly load: number;
                readonly overloaded: boolean;
                readonly queueUnit: string;
                readonly queueAmount: number;
                readonly problem: string;
              }[];
              readonly overloadedCount: number;
              readonly queueByUnit: readonly {
                readonly unit: string;
                readonly amount: number;
              }[];
            };
            readonly coverage: number;
            readonly reads: readonly string[];
          };
          readonly acceptedShift: {
            readonly id: string;
            readonly value: {
              readonly normHours: number;
              readonly masterCloses: number;
              readonly workerCloses: number;
              readonly duplicateFacts: number;
            };
            readonly coverage: number;
            readonly reads: readonly string[];
          };
          readonly scheduleRisk: {
            readonly id: string;
            readonly value: {
              readonly overdue: number;
              readonly onTime: number;
              readonly unevaluated: number;
            };
            readonly coverage: number;
            readonly reads: readonly string[];
          };
        };
        readonly reliability: readonly {
          readonly id: string;
          readonly coverage: number;
        }[];
        readonly areas: readonly {
          readonly areaId: string;
          readonly areaName: string;
          readonly capacity: {
            readonly kind: string;
            readonly amount: number;
          };
          readonly plan: {
            readonly kind: string;
            readonly amount: number;
          };
          readonly queue: {
            readonly kind: string;
            readonly amount: number;
          };
        }[];
        readonly preparation: readonly {
          readonly orderId: string;
          readonly stage: string;
          readonly label: string;
        }[];
      };
    };
    readonly seq: number;
  }[];
};

/** Схема `ShopResponse` из openapi.json. */
export type ShopResponse = {
  readonly apiVersion: string;
  readonly layer: string;
  readonly reality: {
    readonly now: number;
    readonly areas: readonly {
      readonly id: string;
      readonly name: string;
      readonly role: {
        readonly role: string;
        readonly machineClass?: string;
        readonly schedule?: string;
      };
      readonly evidence: string;
      readonly evidenceNote: string;
    }[];
    readonly resources: readonly {
      readonly id: string;
      readonly areaId: string;
      readonly machineClass: string;
      readonly typeId: string;
      readonly typeName: string;
      readonly speed: number;
      readonly chargePieces: number | null;
    }[];
    readonly batches: readonly {
      readonly id: string;
      readonly orderId: string;
      readonly typeId: string;
      readonly qty: number;
      readonly partIds: readonly string[];
      readonly parentId: null;
      readonly tearOff: null;
      readonly countsApart: boolean;
      readonly materialReady: boolean;
      readonly designDocReady: boolean;
      readonly appearedAt: number;
    }[];
    readonly operations: readonly {
      readonly id: string;
      readonly partId: string;
      readonly batchId: string;
      readonly areaId: string;
      readonly sequence: number;
      readonly status: string;
      readonly missing: readonly string[];
      readonly readyAt: number | null;
      readonly startedAt: number | null;
      readonly planned: number;
      readonly done: number;
      readonly scrap: number;
      readonly effort: {
        readonly kind: string;
        readonly amount: number;
      } | null;
      readonly resourceId: string | null;
    }[];
    readonly parts: readonly {
      readonly id: string;
      readonly typeId: string;
      readonly batchId: string;
      readonly status: string;
      readonly sequence: number;
      readonly areaId: string;
      readonly readyAt: number | null;
      readonly startedAt: number | null;
      readonly history: readonly {
        readonly at: number;
        readonly type: string;
        readonly areaId: string;
        readonly sequence: number;
        readonly note: string;
      }[];
    }[];
    readonly downtimes: readonly {
      readonly id: string;
      readonly resourceId: string;
      readonly from: number;
      readonly until: number;
      readonly reason: string;
    }[];
  };
  readonly shift: number;
};

/** Схема `RolesResponse` из openapi.json. */
export type RolesResponse = {
  readonly apiVersion: string;
  readonly layer: string;
  readonly shift: number;
  readonly records: readonly {
    readonly role: string;
    readonly kind: string;
    readonly ref: string;
    readonly at: number | null;
    readonly status?: string;
    readonly contractDue?: number;
    readonly stage?: string;
    readonly stageLabel?: string;
    readonly orderId?: string;
    readonly operationId: string | null;
    readonly norm?: {
      readonly kind: string;
      readonly amount: number;
    };
    readonly trueTime?: number;
    readonly versionId?: string;
    readonly calculatedDue?: number;
    readonly technology: null;
    readonly production: null;
    readonly control: null;
    readonly done?: number;
    readonly scrap?: number;
    readonly areaName?: string;
    readonly capacity?: {
      readonly kind: string;
      readonly amount: number;
    };
    readonly plan?: {
      readonly kind: string;
      readonly amount: number;
    };
    readonly queue?: {
      readonly kind: string;
      readonly amount: number;
    };
  }[];
};

/** Схема `DecisionResponse` из openapi.json. */
export type DecisionResponse = {
  readonly apiVersion: string;
  readonly decision: {
    readonly type: string;
    readonly batchId?: string;
    readonly rank?: number;
    readonly appliedAt: number;
    readonly orderId?: string;
  };
  readonly journal: {
    readonly at: number;
    readonly kind: string;
    readonly subject: string;
    readonly action: string;
    readonly basisMetric: string;
    readonly basisValue: string;
    readonly coverage: number;
    readonly consequence: string;
  };
  readonly event: {
    readonly at: number;
    readonly type: string;
    readonly payload: {
      readonly type: string;
      readonly batchId?: string;
      readonly rank?: number;
      readonly appliedAt: number;
      readonly orderId?: string;
    };
    readonly seq: number;
  };
};

/** Схема `ErrorResponse` из openapi.json. */
export type ErrorResponse = {
  readonly apiVersion: string;
  readonly error: string;
};

/** Схема `UnknownVersionResponse` из openapi.json. */
export type UnknownVersionResponse = {
  readonly apiVersion: string;
  readonly error: string;
  readonly supported: readonly string[];
};

/** Схема `TraceResponse` из openapi.json. */
export type TraceResponse = {
  readonly apiVersion: string;
  readonly meta: {
    readonly seed: number;
    readonly level: string;
    readonly overlay: string;
    readonly horizonShifts: number;
    readonly shiftMinutes: number;
    readonly note: string;
  };
  readonly events: readonly {
    readonly at: number;
    readonly type: string;
    readonly orderId?: string;
    readonly contractDue?: number;
    readonly batchId?: string;
    readonly appearedAt?: number;
    readonly qty?: number;
    readonly operationId?: string;
    readonly areaId?: string;
    readonly readyAt?: number;
    readonly resourceId: string | null;
    readonly startedAt?: number;
    readonly partId?: string;
    readonly typeId?: string;
    readonly sequence?: number;
    readonly done?: number;
    readonly good?: number;
    readonly decisionType?: string;
    readonly appliedAt?: number;
    readonly rank: number | null;
  }[];
  readonly frames: readonly {
    readonly shift: number;
    readonly at: number;
    readonly metrics: {
      readonly portfolio: {
        readonly value: {
          readonly openCount: number;
          readonly remainderNormHours: number;
          readonly ordersWithoutNorm: number;
        };
        readonly coverage: number;
      };
      readonly overload: {
        readonly value: {
          readonly overloadedCount: number;
          readonly queueByUnit: readonly {
            readonly unit: string;
            readonly amount: number;
          }[];
          readonly areas: readonly {
            readonly areaId: string;
            readonly areaName: string;
            readonly load: number;
            readonly overloaded: boolean;
            readonly queueUnit: string;
            readonly queueAmount: number;
            readonly problem: string;
          }[];
        };
        readonly coverage: number;
      };
      readonly acceptedShift: {
        readonly value: {
          readonly normHours: number;
          readonly masterCloses: number;
          readonly workerCloses: number;
          readonly duplicateFacts: number;
        };
        readonly coverage: number;
      };
      readonly scheduleRisk: {
        readonly value: {
          readonly overdue: number;
          readonly onTime: number;
          readonly unevaluated: number;
        };
        readonly coverage: number;
      };
    };
    readonly batches: readonly {
      readonly batchId: string;
      readonly areaId: string;
      readonly status: string;
      readonly waitedMinutes: number;
    }[];
    readonly parts: readonly {
      readonly partId: string;
      readonly batchId: string;
      readonly typeId: string;
      readonly areaId: string;
      readonly status: string;
      readonly sequence: number;
      readonly waitedMinutes: number;
    }[];
    readonly machines: readonly {
      readonly id: string;
      readonly machineClass: string;
      readonly busy: boolean;
      readonly partId: string | null;
      readonly partIds: readonly string[];
    }[];
  }[];
  readonly finance: {
    readonly ledger: readonly {
      readonly at: number;
      readonly amount: number;
      readonly reason: string;
      readonly ref: string;
      readonly balance: number;
    }[];
    readonly summary: {
      readonly opening: number;
      readonly income: number;
      readonly expense: number;
      readonly byReason: {
        readonly payment: number;
        readonly material: number;
        readonly purchase: number;
        readonly upgrade: number;
        readonly overhead: number;
        readonly penalty: number;
      };
    };
  };
};

/** Схема `OfficeResponse` из openapi.json. */
export type OfficeResponse = {
  readonly apiVersion: string;
  readonly layer: string;
  readonly shift: number;
  readonly minute: number;
  readonly warehouse: {
    readonly capacity: number;
    readonly stored: number;
    readonly filled: number;
    readonly orders: readonly {
      readonly orderId: string;
      readonly stockedAt: number;
      readonly pickupAt: number;
      readonly waiting: number;
      readonly pieces: number;
      readonly payment: number;
    }[];
  };
  readonly money: {
    readonly balance: number;
    readonly income: number;
    readonly expense: number;
  };
  readonly offers: readonly {
    readonly id: string;
    readonly lines: readonly {
      readonly typeId: string;
      readonly pieces: number;
    }[];
    readonly material: number;
    readonly blockedArea: null;
    readonly terms: readonly {
      readonly kind: string;
      readonly label: string;
      readonly shifts: number;
      readonly payment: number;
      readonly profit: number;
      readonly risky: boolean;
    }[];
    readonly templateId?: string;
    readonly complexity?: string;
    readonly term?: string;
    readonly shifts?: number;
    readonly payment?: number;
    readonly publishedAt?: number;
    readonly expiresAt?: number;
  }[];
  readonly purchases: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly typeId: string;
    readonly typeName: string;
    readonly machineClass: string;
    readonly price: number;
    readonly opens: readonly string[];
  }[];
  readonly orders: readonly {
    readonly id: string;
    readonly phase: string;
    readonly phaseLabel: string;
    readonly term: string;
    readonly termLabel: string;
    readonly risky: boolean;
    readonly payment: number;
    readonly due: number;
    readonly paid: number;
    readonly result: number;
    readonly material: number;
    readonly launchBlocked: null;
    readonly lines: readonly {
      readonly typeId: string;
      readonly pieces: number;
    }[];
  }[];
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly load: number;
    readonly coverage: number;
    readonly level: number;
    readonly upgradePrice: null;
  }[];
  readonly officeLevel: number;
  readonly officeUpgradePrice: null;
  readonly overheadOn: boolean;
  readonly overheadDebt: number;
  readonly outcome: {
    readonly balance: number;
    readonly profit: number;
    readonly onTime: number;
    readonly missed: number;
    readonly material: number;
    readonly machineCost: number;
    readonly penalties: number;
  } | null;
  readonly journal: readonly {
    readonly at: number;
    readonly action: string;
    readonly consequence: string;
  }[];
  readonly marketRhythm: string;
  readonly nextWaveMinute: null;
};

/** Схема `RecordResponse` из openapi.json. */
export type RecordResponse = {
  readonly apiVersion: string;
  readonly commands: readonly {
    readonly type: string;
    readonly offerId?: string;
    readonly term?: string;
    readonly at: number;
    readonly orderId?: string;
    readonly areaId?: string;
    readonly typeId?: string;
  }[];
  readonly outcome: {
    readonly balance: number;
    readonly onTime: number;
    readonly missed: number;
    readonly penalties: number;
  };
};

/** Схема `GameShopResponse` из openapi.json. */
export type GameShopResponse = {
  readonly apiVersion: string;
  readonly layer: string;
  readonly shift: number;
  readonly reality: {
    readonly now: number;
    readonly areas: readonly {
      readonly id: string;
      readonly name: string;
      readonly role: {
        readonly role: string;
        readonly machineClass?: string;
        readonly schedule?: string;
      };
      readonly evidence: string;
      readonly evidenceNote: string;
    }[];
    readonly resources: readonly {
      readonly id: string;
      readonly areaId: string;
      readonly machineClass: string;
      readonly typeId: string;
      readonly typeName: string;
      readonly speed: number;
      readonly chargePieces: number | null;
    }[];
    readonly batches: readonly {
      readonly id: string;
      readonly orderId: string;
      readonly typeId: string;
      readonly qty: number;
      readonly partIds: readonly string[];
      readonly parentId: null;
      readonly tearOff: null;
      readonly countsApart: boolean;
      readonly materialReady: boolean;
      readonly designDocReady: boolean;
      readonly appearedAt: number;
    }[];
    readonly operations: readonly {
      readonly id: string;
      readonly partId: string;
      readonly batchId: string;
      readonly areaId: string;
      readonly sequence: number;
      readonly status: string;
      readonly missing: readonly string[];
      readonly readyAt: number | null;
      readonly startedAt: number | null;
      readonly planned: number;
      readonly done: number;
      readonly scrap: number;
      readonly effort: {
        readonly kind: string;
        readonly amount: number;
      } | null;
      readonly resourceId: string | null;
    }[];
    readonly parts: readonly {
      readonly id: string;
      readonly typeId: string;
      readonly batchId: string;
      readonly status: string;
      readonly sequence: number;
      readonly areaId: string;
      readonly readyAt: number;
      readonly startedAt: number | null;
      readonly history: readonly {
        readonly at: number;
        readonly type: string;
        readonly areaId: string;
        readonly sequence: number;
        readonly note: string;
      }[];
    }[];
    readonly downtimes: readonly unknown[];
  };
};

/** Схема `AreasResponse` из openapi.json. */
export type AreasResponse = {
  readonly apiVersion: string;
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly role: string;
    readonly machineClass: string | null;
    readonly machineClassLabel: string | null;
    readonly decidesFitness: boolean;
    readonly routeStep: number;
    readonly evidenceNote: string;
  }[];
  readonly resources: readonly {
    readonly id: string;
    readonly areaId: string;
    readonly machineClass: string;
    readonly typeId: string;
    readonly typeName: string;
    readonly speed: number;
    readonly chargePieces: number | null;
  }[];
};

/** Схема `ResourcesResponse` из openapi.json. */
export type ResourcesResponse = {
  readonly apiVersion: string;
  readonly resources: readonly {
    readonly id: string;
    readonly areaId: string;
    readonly machineClass: string;
    readonly typeId: string;
    readonly typeName: string;
    readonly speed: number;
    readonly chargePieces: number | null;
  }[];
  readonly machineTypes: readonly {
    readonly id: string;
    readonly name: string;
    readonly speed: number;
    readonly chargePieces: number | null;
  }[];
};

/** Схема `PartTypesResponse` из openapi.json. */
export type PartTypesResponse = {
  readonly apiVersion: string;
  readonly source: string;
  readonly types: readonly {
    readonly id: string;
    readonly name: string;
    readonly route: readonly {
      readonly areaId: string;
      readonly machineClass: string | null;
      readonly baseMinutes: number;
      readonly spread: number;
      readonly effort: {
        readonly kind: string;
        readonly amount: number;
      } | null;
    }[];
  }[];
};

/** Схема `FilmResponse` из openapi.json. */
export type FilmResponse = {
  readonly apiVersion: string;
  readonly filmVersion: number;
  readonly meta: {
    readonly seed: number;
    readonly level: string;
    readonly overlay: string;
    readonly horizonShifts: number;
    readonly shiftMinutes: number;
    readonly note: string;
  };
  readonly areas: readonly {
    readonly areaId: string;
    readonly areaName: string;
    readonly role: string;
    readonly machineClass: string | null;
    readonly machineClassLabel: string | null;
    readonly decidesFitness: boolean;
    readonly routeStep: number;
    readonly evidenceNote: string;
  }[];
  readonly resources: readonly {
    readonly id: string;
    readonly areaId: string;
    readonly machineClass: string;
    readonly typeId: string;
    readonly typeName: string;
    readonly speed: number;
    readonly chargePieces: number | null;
  }[];
  readonly machineTypes: readonly {
    readonly id: string;
    readonly name: string;
    readonly speed: number;
    readonly chargePieces: number | null;
  }[];
  readonly partTypes: readonly {
    readonly id: string;
    readonly name: string;
    readonly route: readonly {
      readonly machineClass: string | null;
      readonly areaId: string;
      readonly baseMinutes: number;
      readonly spread: number;
      readonly effort: {
        readonly kind: string;
        readonly amount: number;
      } | null;
    }[];
  }[];
  readonly prices: readonly {
    readonly typeId: string;
    readonly pricePerPiece: number;
    readonly materialPerPiece: number;
  }[];
  readonly orders: readonly {
    readonly id: string;
    readonly typeIds: readonly string[];
    readonly pieces: number;
    readonly batchIds: readonly string[];
    readonly launchedAt: number;
  }[];
  readonly commands: readonly {
    readonly type: string;
    readonly offerId?: string;
    readonly term?: string;
    readonly at: number;
    readonly orderId?: string;
  }[];
  readonly events: readonly {
    readonly at: number;
    readonly type: string;
    readonly decisionType?: string;
    readonly batchId?: string;
    readonly appliedAt?: number;
    readonly rank: null;
    readonly orderId?: string;
    readonly contractDue?: number;
    readonly appearedAt?: number;
    readonly qty?: number;
    readonly operationId?: string;
    readonly areaId?: string;
    readonly readyAt?: number;
    readonly resourceId: string | null;
    readonly startedAt?: number;
    readonly partId?: string;
    readonly typeId?: string;
    readonly sequence?: number;
    readonly done?: number;
    readonly good?: number;
  }[];
  readonly frames: readonly {
    readonly shift: number;
    readonly at: number;
    readonly metrics: {
      readonly portfolio: {
        readonly value: {
          readonly openCount: number;
          readonly remainderNormHours: number;
          readonly ordersWithoutNorm: number;
        };
        readonly coverage: number;
      };
      readonly overload: {
        readonly value: {
          readonly overloadedCount: number;
          readonly queueByUnit: readonly unknown[];
          readonly areas: readonly {
            readonly areaId: string;
            readonly areaName: string;
            readonly load: number;
            readonly overloaded: boolean;
            readonly queueUnit: string;
            readonly queueAmount: number;
            readonly problem: string;
          }[];
        };
        readonly coverage: number;
      };
      readonly acceptedShift: {
        readonly value: {
          readonly normHours: number;
          readonly masterCloses: number;
          readonly workerCloses: number;
          readonly duplicateFacts: number;
        };
        readonly coverage: number;
      };
      readonly scheduleRisk: {
        readonly value: {
          readonly overdue: number;
          readonly onTime: number;
          readonly unevaluated: number;
        };
        readonly coverage: number;
      };
    };
    readonly batches: readonly {
      readonly batchId: string;
      readonly areaId: string;
      readonly status: string;
      readonly waitedMinutes: number;
    }[];
    readonly parts: readonly {
      readonly partId: string;
      readonly batchId: string;
      readonly typeId: string;
      readonly areaId: string;
      readonly status: string;
      readonly sequence: number;
      readonly waitedMinutes: number;
    }[];
    readonly machines: readonly {
      readonly id: string;
      readonly machineClass: string;
      readonly busy: boolean;
      readonly partId: null;
      readonly partIds: readonly unknown[];
    }[];
  }[];
  readonly outcome: {
    readonly balance: number;
    readonly onTime: number;
    readonly missed: number;
    readonly penalties: number;
  };
  readonly finance: {
    readonly ledger: readonly {
      readonly at: number;
      readonly amount: number;
      readonly reason: string;
      readonly ref: string;
      readonly balance: number;
    }[];
    readonly summary: {
      readonly opening: number;
      readonly income: number;
      readonly expense: number;
      readonly byReason: {
        readonly payment: number;
        readonly material: number;
        readonly purchase: number;
        readonly upgrade: number;
        readonly overhead: number;
        readonly penalty: number;
      };
    };
  };
};

/** Схема `RewindResponse` из openapi.json. */
export type RewindResponse = {
  readonly apiVersion: string;
  readonly shift: number;
  readonly cutoff: number;
  readonly kept: number;
  readonly dropped: number;
  readonly scenario: {
    readonly id: string;
    readonly name: string;
    readonly createdAt: string;
    readonly cutoff: number;
    readonly dropped: readonly {
      readonly type: string;
      readonly offerId: string;
      readonly term: string;
      readonly at: number;
    }[];
    readonly kept: readonly {
      readonly type: string;
      readonly offerId: string;
      readonly term: string;
      readonly at: number;
    }[];
    readonly outcome: {
      readonly balance: number;
      readonly onTime: number;
      readonly missed: number;
      readonly penalties: number;
    };
    readonly orders: number;
  };
  readonly scenarios: number;
  readonly office: {
    readonly layer: string;
    readonly shift: number;
    readonly minute: number;
    readonly warehouse: {
      readonly capacity: number;
      readonly stored: number;
      readonly filled: number;
      readonly orders: readonly unknown[];
    };
    readonly money: {
      readonly balance: number;
      readonly income: number;
      readonly expense: number;
    };
    readonly offers: readonly {
      readonly id: string;
      readonly lines: readonly {
        readonly typeId: string;
        readonly pieces: number;
      }[];
      readonly material: number;
      readonly blockedArea: null;
      readonly terms: readonly {
        readonly kind: string;
        readonly label: string;
        readonly shifts: number;
        readonly payment: number;
        readonly profit: number;
        readonly risky: boolean;
      }[];
    }[];
    readonly purchases: readonly {
      readonly areaId: string;
      readonly areaName: string;
      readonly typeId: string;
      readonly typeName: string;
      readonly machineClass: string;
      readonly price: number;
      readonly opens: readonly string[];
    }[];
    readonly orders: readonly {
      readonly id: string;
      readonly phase: string;
      readonly phaseLabel: string;
      readonly term: string;
      readonly termLabel: string;
      readonly risky: boolean;
      readonly payment: number;
      readonly due: number;
      readonly paid: number;
      readonly result: number;
      readonly material: number;
      readonly launchBlocked: null;
      readonly lines: readonly {
        readonly typeId: string;
        readonly pieces: number;
      }[];
    }[];
    readonly areas: readonly {
      readonly areaId: string;
      readonly areaName: string;
      readonly load: number;
      readonly coverage: number;
      readonly level: number;
      readonly upgradePrice: null;
    }[];
    readonly officeLevel: number;
    readonly officeUpgradePrice: null;
    readonly overheadOn: boolean;
    readonly overheadDebt: number;
    readonly outcome: null;
    readonly journal: readonly {
      readonly at: number;
      readonly action: string;
      readonly consequence: string;
    }[];
    readonly marketRhythm: string;
    readonly nextWaveMinute: null;
  };
};

/** Схема `ScenarioListResponse` из openapi.json. */
export type ScenarioListResponse = {
  readonly apiVersion: string;
  readonly scenarios: readonly {
    readonly id: string;
    readonly name: string;
    readonly createdAt: string;
    readonly cutoff: number;
    readonly dropped: number;
    readonly kept: number;
    readonly orders: number;
    readonly outcome: {
      readonly balance: number;
      readonly onTime: number;
      readonly missed: number;
      readonly penalties: number;
    };
  }[];
};

/** Схема `ScenarioRemovedResponse` из openapi.json. */
export type ScenarioRemovedResponse = {
  readonly apiVersion: string;
  readonly removed: string;
  readonly scenarios: number;
};

/** Схема `EventTypes` из openapi.json. */
export type EventTypes = "shift-started" | "shift-completed" | "metrics-updated" | "decision-applied" | "session-finished";
