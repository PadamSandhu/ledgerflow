import { ledgerSuite } from './ledger.test';
import { idempotencySuite } from './idempotency.test';
import { paymentsSuite } from './payments.test';

ledgerSuite.run();
idempotencySuite.run();
paymentsSuite.run();
