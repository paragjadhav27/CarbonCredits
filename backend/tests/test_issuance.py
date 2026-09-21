import pytest

from models.credit_issuance import CreditIssuance
from services.issuance_service import advance_status, apply_review_rules


def test_issuance_status_flow_and_review_requirements():
    record = CreditIssuance(id=1, registry="VERRA", methodology="VM0007")
    advance_status(record, "SUBMITTED")
    assert record.status == "SUBMITTED"
    advance_status(record, "UNDER_VERIFICATION")
    with pytest.raises(ValueError, match="verifier"):
        apply_review_rules(record, "UNDER_VERIFICATION")

    record.verifier_name = "Independent VVB"
    apply_review_rules(record, "UNDER_VERIFICATION")
    advance_status(record, "VERIFIED")
    with pytest.raises(ValueError, match="verified_annual_tco2e"):
        apply_review_rules(record, "VERIFIED")

    record.verified_annual_tco2e = 123.4
    apply_review_rules(record, "VERIFIED")
    apply_review_rules(record, "ISSUED")
    advance_status(record, "ISSUED")
    assert record.registry_serial_number.startswith("CC-TRACK-VCS")


def test_issuance_rejects_illegal_transition():
    record = CreditIssuance(status="NOT_SUBMITTED")
    with pytest.raises(ValueError, match="Cannot move issuance"):
        advance_status(record, "VERIFIED")
