import pytest

from pipeline.geometry import assembly_bounds, housing_clearance

TRAY = (0.0, 0.0, 44.7, 16.6)


def test_an_overlapping_housing_moves_until_the_gap_is_10_mm():
    assert housing_clearance(TRAY, (5.8, 10.5, 17.4, 18.0)) == pytest.approx(16.1)


def test_a_housing_already_10_mm_behind_the_tray_stays():
    assert housing_clearance(TRAY, (5.8, 26.6, 17.4, 34.0)) == 0.0


def test_a_housing_10_mm_beside_the_tray_stays():
    assert housing_clearance(TRAY, (54.7, 0.0, 70.0, 12.0)) == 0.0


def test_a_housing_less_than_10_mm_beside_the_tray_still_moves():
    assert housing_clearance(TRAY, (48.0, 0.0, 60.0, 12.0)) == pytest.approx(26.6)


def test_no_bounds_means_no_move():
    assert housing_clearance(None, (0, 0, 1, 1)) == 0.0


def test_a_trace_toward_the_tray_is_the_nearest_point():
    housing = (0.0, 20.0, 18.0, 32.0)
    trace = {
        "type": "trace_cloth",
        "width": 2.8,
        "line_from": {"x": 2.0, "y": 10.0},
        "line_to": {"x": 16.0, "y": 10.0},
    }
    built = assembly_bounds(housing, [trace])
    assert built[1] == pytest.approx(8.6)
    assert housing_clearance(TRAY, built) == pytest.approx(18.0)
    assert housing_clearance(TRAY, housing) == pytest.approx(6.6)
