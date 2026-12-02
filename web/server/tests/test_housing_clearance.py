import pytest

from pipeline.geometry import housing_clearance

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
