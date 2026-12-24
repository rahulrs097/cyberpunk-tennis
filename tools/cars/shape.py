"""The parked cars' bodies, as smooth functions of space (metres: x forward,
y out to one side, z up). A body is where three curved outlines overlap (the
side view, the view from above and the cross-section), rounded where they meet,
with a cabin melted onto it. A function gives exact normals however few
triangles are kept, and it's the normals that make paint look like paint."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d


def curve(pts, soft=.04):
    """a smooth line through (at, value) points"""
    p = np.array(sorted(pts), float)
    t = np.linspace(p[0, 0] - .5, p[-1, 0] + .5, 2000)
    v = PchipInterpolator(p[:, 0], p[:, 1])(np.clip(t, p[0, 0], p[-1, 0]))
    # (straight on past the ends)
    a, b = (p[1, 1] - p[0, 1]) / (p[1, 0] - p[0, 0]), (p[-1, 1] - p[-2, 1]) / (p[-1, 0] - p[-2, 0])
    v = v + np.where(t < p[0, 0], (t - p[0, 0]) * a, 0) + np.where(t > p[-1, 0], (t - p[-1, 0]) * b, 0)
    if soft: v = gaussian_filter1d(v, soft / (t[1] - t[0]), mode='nearest')
    return lambda x: np.interp(x, t, v)


def smax(a, b, r):   # the larger, its corner rounded by about r
    h = np.maximum(r - np.abs(a - b), 0) / r
    return np.maximum(a, b) + h * h * r * .25


def smin(a, b, r): return -smax(-a, -b, r)


class Car:
    def __init__(self, name, **k):
        self.name = name
        self.__dict__.update(k)
        self.deck, self.plan, self.side = curve(k['deck'], .05), curve(k['plan'], .10), curve(k['side'], .008)
        self.nose, self.tail = curve(k['nose'], .02), curve(k['tail'], .02)
        self.roof, self.cabin = curve(k['roof'], .06), curve(k['cabin'], .10)

    def wide(self, x, z):   # half the width of the lower body at x, z
        w = self.half * self.plan(x) + self.side(z)
        for ax in self.axles:   # the arches stand out a little
            d = np.hypot(x - ax, z - self.wheel)
            w = w + .016 * np.exp(-((d - self.arch - .03) / .07) ** 2)
        return w

    def glass_wide(self, x, z):   # half the width of the cabin
        b = z - self.belt
        return self.cab * self.cabin(x) - self.lean * b - .10 * b * b

    def lower(self, x, y, z):
        y = np.abs(y); v = y / self.half
        fold = .010 * np.exp(-((y - .56 - .05 * (x - 1.4)) / .045) ** 2) * np.clip((x - .9) / .3, 0, 1)   # two folds along the bonnet
        top = (z - self.deck(x) + self.crown * v ** 2.6 - fold) * .97
        side = (y - self.wide(x, z)) * .98
        front = (x - self.nose(z) + self.round_f * v ** 2.7) * .92
        rear = (self.tail(z) + self.round_r * v ** 3.0 - x) * .94
        f = smax(top, side, .10)
        f = smax(f, smax(front, rear, .01), .13)
        return smax(f, self.floor - z, .05)

    def upper(self, x, y, z):
        y = np.abs(y); v = y / .7
        xs = x + np.where(x > self.mid, self.bow_f, -self.bow_r) * v * v * np.clip(np.abs(x - self.mid) / .5, 0, 1)
        k = self.roof(xs)
        g = (self.roof(xs + .01) - self.roof(xs - .01)) / .02
        top = (z - k + self.crown_r * v * v) / np.sqrt(1 + g * g)
        side = (y - self.glass_wide(x, z)) * .90
        f = smax(smax(top, side, .10), self.belt - .12 - z, .02)
        return np.maximum(f, self.tail(z) + self.round_r * np.minimum(v, 1.3) ** 3.0 + .06 - x)   # (never past the tail)

    def body(self, x, y, z):   # below 0 inside
        return smin(self.lower(x, y, z), self.upper(x, y, z), self.join)

    def well(self, x, y, z):   # the wheel arches cut into it
        d = np.minimum(*[np.hypot(x - a, z - self.wheel) for a in self.axles]) - self.arch
        return np.maximum(d, .5 - np.abs(y))

    def f(self, x, y, z): return np.maximum(self.body(x, y, z), -self.well(x, y, z))

    def normal(self, P, fn=None, e=.002):
        fn = fn or self.body
        x, y, z = P.T
        n = np.stack([fn(x + e, y, z) - fn(x - e, y, z), fn(x, y + e, z) - fn(x, y - e, z), fn(x, y, z + e) - fn(x, y, z - e)], 1)
        l = np.linalg.norm(n, axis=1, keepdims=True)
        return n / np.maximum(l, 1e-9), l[:, 0] / (2 * e)

    def onto(self, P, steps=4, fn=None):   # moves points onto the body's surface
        fn = fn or self.body
        for _ in range(steps):
            n, l = self.normal(P, fn)
            P = P - n * (fn(*P.T) / np.maximum(l, .3))[:, None]
        return P


SEDAN = Car('sedan',
    half=.915, floor=.17, belt=.95, axles=(1.40, -1.40), wheel=.335, arch=.385, mid=-.35,
    deck=[(-2.35, 1.03), (-2.05, 1.045), (-1.6, 1.03), (-.8, 1.0), (.5, .97), (1.0, .945), (1.5, .885), (1.95, .80), (2.2, .725), (2.35, .66)],
    crown=.075, crown_r=.055,
    plan=[(-2.35, .915), (-1.9, .97), (-1.4, 1.0), (0, .985), (1.35, 1.0), (1.9, .955), (2.3, .89)],
    side=[(.15, -.085), (.24, -.040), (.34, -.026), (.46, -.024), (.58, -.013), (.70, .0), (.735, .002), (.77, -.006), (.86, -.032), (.95, -.066), (1.05, -.11)],
    nose=[(.15, 2.10), (.24, 2.21), (.36, 2.255), (.50, 2.27), (.62, 2.265), (.70, 2.24), (.80, 2.12)], round_f=.36,
    tail=[(.15, -2.12), (.28, -2.27), (.42, -2.31), (.60, -2.30), (.78, -2.285), (.92, -2.32), (1.0, -2.345), (1.08, -2.34)], round_r=.20,
    roof=[(1.45, .72), (1.08, .915), (.60, 1.165), (.20, 1.355), (-.15, 1.435), (-.45, 1.45), (-.85, 1.415), (-1.25, 1.29), (-1.70, 1.09), (-2.05, .93)],
    cab=.795, lean=.46, cabin=[(-1.9, .80), (-1.4, .90), (-.8, .985), (-.2, 1.0), (.4, .98), (1.0, .92)],
    bow_f=.17, bow_r=.16, join=.05,
    rims='five', mirror=(.66, 1.0), plate_f=.47, plate_r=.60, fin=-1.0, number='CT 1540', boot=True, glass_roof=(-.78, .02), clad=.05,
    door=.86, pillar=-.17, rear_door=-1.02, last=-1.36, quarter=-.98, cowl=1.03, cowl_z=.955, screen_top=1.385, back_low=1.085, back_top=1.365,
    intake=(.235, .385, .60), grille=None, lamp=.665, lamp_in=.46, lamp_back=.42, bar=True, badge=.72, tail_lamp=.90, tail_in=.40, tail_back=.34)

HATCH = Car('hatch',
    half=.890, floor=.17, belt=.96, axles=(1.29, -1.25), wheel=.325, arch=.375, mid=-.45,
    deck=[(-2.1, 1.02), (-1.4, 1.03), (-.6, 1.01), (.5, .985), (.95, .965), (1.4, .91), (1.75, .835), (1.98, .755), (2.1, .69)],
    crown=.075, crown_r=.05,
    plan=[(-2.1, .915), (-1.7, .97), (-1.25, 1.0), (0, .985), (1.25, 1.0), (1.7, .955), (2.05, .89)],
    side=[(.15, -.085), (.24, -.040), (.36, -.024), (.50, -.030), (.62, -.016), (.74, .0), (.785, .003), (.82, -.006), (.90, -.032), (.98, -.06), (1.08, -.10)],
    nose=[(.15, 1.88), (.24, 1.98), (.36, 2.02), (.52, 2.035), (.64, 2.03), (.73, 2.00), (.83, 1.88)], round_f=.36,
    tail=[(.15, -1.80), (.28, -1.95), (.42, -2.00), (.58, -2.005), (.75, -1.995), (.95, -1.965), (1.1, -1.92)], round_r=.20,
    roof=[(1.35, .74), (1.02, .925), (.55, 1.20), (.18, 1.40), (-.15, 1.475), (-.6, 1.49), (-1.15, 1.45), (-1.52, 1.385), (-1.66, 1.31), (-1.82, 1.13), (-1.95, .97), (-2.10, .78)],
    cab=.780, lean=.42, cabin=[(-1.9, .89), (-1.4, .95), (-.8, .99), (-.2, 1.0), (.4, .98), (1.0, .92)],
    bow_f=.17, bow_r=.10, join=.05,
    rims='ten', mirror=(.62, 1.01), plate_f=.47, plate_r=.52, fin=-1.25, number='CT 3040', boot=False, glass_roof=None, clad=.06,
    door=.82, pillar=-.20, rear_door=-.93, last=-1.30, quarter=-.90, cowl=.98, cowl_z=.965, screen_top=1.42, back_low=1.11, back_top=1.385,
    intake=(.235, .385, .56), grille=(.545, .665, .47), lamp=.70, lamp_in=.44, lamp_back=.40, bar=False, badge=.755, tail_lamp=.93, tail_in=.46, tail_back=.30)

SUV = Car('suv',
    half=.950, floor=.215, belt=1.09, axles=(1.42, -1.40), wheel=.375, arch=.430, mid=-.5,
    deck=[(-2.35, 1.13), (-1.6, 1.15), (-.6, 1.13), (.6, 1.11), (1.05, 1.09), (1.5, 1.045), (1.95, .97), (2.18, .89), (2.32, .81)],
    crown=.065, crown_r=.05,
    plan=[(-2.35, .925), (-1.9, .975), (-1.4, 1.0), (0, .985), (1.4, 1.0), (1.9, .965), (2.3, .905)],
    side=[(.18, -.075), (.29, -.036), (.42, -.022), (.58, -.026), (.72, -.012), (.85, .0), (.895, .003), (.93, -.006), (1.02, -.030), (1.10, -.055), (1.20, -.09)],
    nose=[(.18, 2.08), (.30, 2.20), (.44, 2.245), (.62, 2.265), (.78, 2.26), (.87, 2.23), (.97, 2.10)], round_f=.34,
    tail=[(.18, -2.05), (.32, -2.22), (.48, -2.27), (.66, -2.27), (.85, -2.24), (1.05, -2.22), (1.2, -2.19)], round_r=.19,
    roof=[(1.50, .86), (1.13, 1.05), (.68, 1.31), (.30, 1.525), (-.05, 1.615), (-.6, 1.64), (-1.3, 1.605), (-1.74, 1.55), (-1.90, 1.46), (-2.05, 1.24), (-2.20, .98)],
    cab=.835, lean=.40, cabin=[(-2.1, .89), (-1.5, .95), (-.8, .99), (-.2, 1.0), (.4, .98), (1.1, .92)],
    bow_f=.17, bow_r=.10, join=.05,
    rims='twin', mirror=(.74, 1.15), plate_f=.55, plate_r=.66, fin=-1.45, number='CT 7760', boot=False, glass_roof=(-1.15, -.02), clad=.14,
    door=.92, pillar=-.17, rear_door=-1.02, last=-1.62, quarter=-1.05, cowl=1.10, cowl_z=1.095, screen_top=1.565, back_low=1.25, back_top=1.54,
    intake=(.30, .455, .60), grille=(.645, .80, .56), lamp=.835, lamp_in=.50, lamp_back=.40, bar=False, badge=.725, tail_lamp=1.06, tail_in=.38, tail_back=.32)

CARS = [SEDAN, HATCH, SUV]
