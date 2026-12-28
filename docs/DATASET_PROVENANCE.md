# Dataset Provenance & Immutability Manifest

All existing benchmark/example JSON files in this repository are **strictly immutable** under the project preservation directive. Do not edit, overwrite, rename, or reformat these files automatically.

Baseline integrity is enforced automatically in CI by `platform/tests/e2e-and-security.test.ts` via `verifyDatasetsIntegrity()` in `platform/validator/src/index.ts`.

| Relative Path | SHA-256 | Licence / Provenance |
| :--- | :--- | :--- |
| `agents/api-testing/examples/sample-api-suite.json` | `E5CF81C789BA77097417148E688312C3877E8963D046E0B751135BAD1C8BFA93` | Repository synthetic fixture (first-party) |
| `agents/browser-testing/examples/email-dataset.json` | `F47023BC2AA847833EEB91602D4C85B6EEBC656B9C6F9D2240C5416B70192908` | Repository synthetic email fixture (first-party) |
| `agents/browser-testing/examples/sample-suite.json` | `5C3EDEE2F75E6096B49918FAAC2E4E55CFB45B11F1F8D18CF4ACE25D9B9ED356` | Repository synthetic fixture (first-party) |
| `agents/bug-verification/examples/sample-bug-findings.json` | `A1F07F7BE53EC1B613861F0DF0EDFDB2084904087763314EA01772021679DECE` | Repository synthetic fixture (first-party) |
| `agents/chatbot-eval/examples/sample-eval-dataset.json` | `F0DF9C4C3A8E2046CC657C25B7DAA8E0509E32D75A1507DF9F9D4F507192137C` | Repository synthetic fixture (first-party) |
| `agents/code-analysis/examples/sample-analysis-config.json` | `10D27BD7D503FB6D9319E256E50E0E3E7CEB543EFCB2D8A7C721C0CC3C650484` | Repository synthetic fixture (first-party) |
| `agents/media-upload-testing/examples/sample-upload-suite.json` | `73519FE78CED093E8BF46023F8E02853F38D9FADF7ED45FB5EBFC3FBC60CCCA4` | Repository synthetic fixture (first-party) |
| `agents/orchestrator/examples/sample-workflow.json` | `83E73CBAD84CE4FA9F9C28253335D804231EED40918CBE051CC98D87BC58BF1D` | Repository synthetic fixture (first-party) |
| `agents/performance-testing/examples/sample-perf-suite.json` | `551C78AA2F0C9F5D9CAB53C6F6F2419114CF30884707FF5C41A0E30DAC5B3373` | Repository synthetic fixture (first-party) |
| `agents/reporting/examples/sample-report-input.json` | `C32DFBA0CBD064BC5867F8585067E855D15A7717FC111DA6B988DFB7A6021056` | Repository synthetic fixture (first-party) |
| `agents/security-privacy/examples/sample-security-suite.json` | `901FA9B41E738531DA26881048C697C97C02F771DDA214087064939958604C79` | Repository synthetic fixture (first-party) |
| `agents/unified-coordinator/examples/sample-unified-workflow.json` | `38B0EA987EB0D57947343D4B4E7638F8FAB14DD8042ADAA3C5E79BBD5C9BCE26` | Repository synthetic fixture (first-party) |

## Adding New Datasets

1. Place new evaluation fixtures in a **new, separately named file** (never overwrite files above).
2. Document source, licence, version, schema, expected outcomes, and evaluation methodology.
3. Verify licence approval before registering remote datasets via `POST /api/datasets`.
