import { ledgerSuite } from './ledger.test';
import { idempotencySuite } from './idempotency.test';
import { paymentsSuite } from './payments.test';
import { apiUiSuite } from './api-ui.test';

ledgerSuite.run();
idempotencySuite.run();
paymentsSuite.run();
apiUiSuite.run();
