"""Compare two height calibrations in held-out geographic areas.

Run after the atlas build and fetch_heights.py. This is agreement with the
mapped values (mostly scaled floor counts), not a survey of actual elevations.
"""

import numpy as np
from fit_heights import ATLAS, calibrate, key, read, samples


def baseline(train, x):
    """The prior citywide median curve on the 4 m overviews."""
    points = []
    edges = [0, 4, 6, 8, 10, 13, 17, 22, 30, 45, 100]
    for lo, hi in zip(edges, edges[1:]):
        group = train[(train[:, 5] >= lo) & (train[:, 5] < hi)]
        if len(group) >= 25:
            points.append(np.median(group[:, [5, 4]], axis=0))
    xp, yp = np.array(points).T
    yp = np.maximum.accumulate(yp)
    return np.clip(np.where(x > xp[-1], x*yp[-1]/xp[-1], np.interp(x, xp, yp)), 3.2, 100)


def evaluate(fine, coarse):
    pairs = {}
    for path in sorted(ATLAS.glob("*.bin")):
        for obj in read(path).get("objects", []):
            if obj[1] != "b" or (obj[5] >> 6) & 3 < 2:
                continue
            k = key(obj)
            h = obj[3] / 2.7
            if k in fine and k in coarse and 3 <= h <= 100:
                pairs[k] = [fine[k], obj[4], *obj[6][:2], h, coarse[k]]
    data = np.array(list(pairs.values()))
    # Group nearby footprints so neighbouring blocks are held out together.
    fold = (np.floor(data[:, 2]/2000)*31 + np.floor(data[:, 3]/1000)*13) % 5
    old = np.zeros(len(data))
    new = np.zeros(len(data))
    for i in range(5):
        train = data[fold != i]
        test = data[fold == i]
        old[fold == i] = baseline(train, test[:, 5])
        new[fold == i] = calibrate(train, test[:, :4])
    print("Paired footprints", len(data))
    for label, pred in (("4m citywide", old), ("2m local", new)):
        delta = np.abs(data[:, 4]-pred)
        print(label, "mean, median absolute error and RMSE (m)",
              np.round([delta.mean(), np.median(delta), np.sqrt(np.mean(delta**2))], 3))
    if np.mean(abs(data[:,4] - new)) >= np.mean(abs(data[:,4] - old)):
        raise AssertionError("Local calibration failed to improve agreement")


if __name__ == "__main__":
    evaluate(samples(2), samples(4))
