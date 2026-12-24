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
    # (what only some of them have) high: the top of the drawing; win_top: how high the side windows go; two_tone: a
    # black roof; cover: a pickup's black bed cover, from x to x; split: the gap between its cab and its bed
    # inset: how far the cabin's back stands in from the tail
    high, win_top, two_tone, cover, split, inset = 1.74, 9, False, None, None, .06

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
        back = self.tail(z) + self.round_r * np.minimum(v, 1.3) ** 3.0 + self.inset - x   # (never past the tail)
        return smax(f, back, .09) if self.inset < .05 else np.maximum(f, back)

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

COUPE = Car('coupe',
    half=.930, floor=.135, belt=.855, axles=(1.33, -1.27), wheel=.338, arch=.376, mid=-.40,
    deck=[(-2.25, .965), (-2.10, .945), (-1.75, .915), (-1.2, .915), (-.5, .885), (.5, .86), (1.0, .845), (1.5, .80), (1.9, .705), (2.12, .615), (2.28, .54)],
    crown=.045, crown_r=.055,
    plan=[(-2.25, .925), (-1.8, .985), (-1.27, 1.0), (-.55, .965), (.1, .955), (.7, .968), (1.33, 1.0), (1.85, .95), (2.2, .87)],
    side=[(.12, -.080), (.20, -.034), (.30, -.022), (.42, -.034), (.54, -.022), (.64, .0), (.675, .003), (.71, -.006), (.78, -.030), (.86, -.062), (.96, -.11)],
    nose=[(.12, 2.02), (.20, 2.14), (.30, 2.185), (.42, 2.19), (.52, 2.17), (.60, 2.11), (.70, 1.98)], round_f=.40,
    tail=[(.12, -1.98), (.26, -2.13), (.40, -2.18), (.56, -2.18), (.72, -2.17), (.86, -2.22), (.93, -2.255), (1.0, -2.25)], round_r=.22,
    roof=[(1.40, .60), (1.00, .82), (.50, 1.055), (.12, 1.205), (-.20, 1.265), (-.45, 1.275), (-.85, 1.235), (-1.3, 1.12), (-1.75, .965), (-2.1, .82)],
    cab=.775, lean=.56, cabin=[(-1.9, .70), (-1.4, .84), (-.8, .965), (-.2, 1.0), (.4, .975), (1.0, .90)],
    bow_f=.18, bow_r=.18, join=.07,
    rims='five', mirror=(.52, .90), plate_f=.33, plate_r=.42, fin=-1.05, number='CT 9110', boot=True, glass_roof=None, clad=.03,
    door=.72, pillar=-.52, rear_door=None, last=-1.18, quarter=None, cowl=.94, cowl_z=.845, screen_top=1.215, back_low=.965, back_top=1.195,
    intake=(.18, .32, .66), grille=None, lamp=.565, lamp_in=.50, lamp_back=.46, bar=False, badge=.62, tail_lamp=.79, tail_in=.34, tail_back=.34)

CITY = Car('city',
    half=.815, floor=.165, belt=.955, axles=(1.12, -1.12), wheel=.295, arch=.340, mid=-.35, two_tone=True,
    deck=[(-1.75, 1.01), (-1.1, 1.02), (-.4, 1.0), (.5, .985), (.85, .965), (1.2, .915), (1.48, .85), (1.66, .78), (1.78, .71)],
    crown=.075, crown_r=.05,
    plan=[(-1.75, .90), (-1.45, .965), (-1.1, 1.0), (0, .985), (1.1, 1.0), (1.45, .95), (1.72, .88)],
    side=[(.14, -.080), (.23, -.036), (.35, -.020), (.50, -.028), (.62, -.014), (.74, .0), (.785, .003), (.82, -.006), (.90, -.030), (.98, -.056), (1.08, -.095)],
    nose=[(.14, 1.60), (.23, 1.68), (.36, 1.72), (.52, 1.735), (.66, 1.73), (.76, 1.70), (.86, 1.58)], round_f=.33,
    tail=[(.14, -1.55), (.27, -1.68), (.42, -1.725), (.58, -1.73), (.75, -1.72), (.95, -1.695), (1.1, -1.66)], round_r=.20,
    roof=[(1.28, .74), (.98, .925), (.62, 1.20), (.34, 1.395), (.02, 1.485), (-.4, 1.51), (-.95, 1.485), (-1.32, 1.43), (-1.45, 1.35), (-1.58, 1.16), (-1.69, .98), (-1.82, .78)],
    cab=.715, lean=.32, cabin=[(-1.7, .89), (-1.2, .95), (-.7, .99), (-.1, 1.0), (.4, .98), (.9, .92)],
    bow_f=.15, bow_r=.09, join=.05,
    rims='ten', mirror=(.66, 1.01), plate_f=.42, plate_r=.50, fin=-1.10, number='CT 0500', boot=False, glass_roof=None, clad=.05,
    door=.80, pillar=-.38, rear_door=None, last=-1.22, quarter=None, cowl=.95, cowl_z=.965, screen_top=1.425, back_low=1.10, back_top=1.41,
    intake=(.23, .36, .50), grille=None, lamp=.735, lamp_in=.42, lamp_back=.34, bar=False, badge=.70, tail_lamp=.92, tail_in=.46, tail_back=.26)

VAN = Car('van',
    half=.925, floor=.20, belt=1.08, axles=(1.40, -1.42), wheel=.335, arch=.385, mid=-.30, high=1.98, win_top=1.62, inset=.012,
    deck=[(-2.3, 1.16), (-1.0, 1.16), (.6, 1.13), (1.15, 1.10), (1.6, 1.04), (1.95, .955), (2.15, .875), (2.28, .80)],
    crown=.065, crown_r=.045,
    plan=[(-2.3, .955), (-1.95, .985), (-1.4, 1.0), (0, .995), (1.4, 1.0), (1.85, .96), (2.22, .895)],
    side=[(.17, -.075), (.28, -.034), (.40, -.018), (.56, -.022), (.70, -.010), (.82, .0), (.865, .003), (.90, -.004), (1.0, -.018), (1.10, -.032), (1.20, -.05)],
    nose=[(.17, 2.04), (.28, 2.16), (.42, 2.205), (.60, 2.22), (.76, 2.215), (.86, 2.18), (.96, 2.05)], round_f=.32,
    tail=[(.17, -2.12), (.30, -2.22), (.46, -2.25), (.66, -2.25), (.90, -2.235), (1.2, -2.215), (1.8, -2.17)], round_r=.12,
    roof=[(1.70, .88), (1.32, 1.08), (.88, 1.40), (.52, 1.66), (.20, 1.79), (-.2, 1.835), (-1.0, 1.85), (-1.8, 1.84), (-2.08, 1.815), (-2.16, 1.68), (-2.23, 1.15), (-2.28, .90)],
    cab=.885, lean=.17, cabin=[(-2.2, .965), (-1.6, .99), (-.8, 1.0), (.3, 1.0), (.8, .975), (1.3, .92)],
    bow_f=.17, bow_r=.05, join=.05,
    rims='steel', mirror=(.98, 1.17), plate_f=.50, plate_r=.62, fin=-.9, number='CT 4310', boot=False, glass_roof=None, clad=.10,
    door=1.08, pillar=.10, rear_door=-.98, last=.02, quarter=None, cowl=1.27, cowl_z=1.10, screen_top=1.70, back_low=1.22, back_top=1.66,
    intake=(.28, .42, .58), grille=(.60, .74, .50), lamp=.80, lamp_in=.50, lamp_back=.38, bar=False, badge=.67, tail_lamp=1.00, tail_in=.70, tail_back=.24)

PICKUP = Car('pickup',
    half=.955, floor=.25, belt=1.13, axles=(1.44, -1.40), wheel=.395, arch=.450, mid=.18, high=1.86, cover=(-2.16, -1.06), split=-.955,
    deck=[(-2.35, 1.165), (-1.6, 1.165), (-.9, 1.16), (.2, 1.15), (.9, 1.145), (1.4, 1.115), (1.85, 1.06), (2.12, .985), (2.30, .90)],
    crown=.050, crown_r=.05,
    plan=[(-2.35, .965), (-1.95, .985), (-1.4, 1.0), (0, .985), (1.44, 1.0), (1.9, .965), (2.3, .91)],
    side=[(.21, -.075), (.33, -.036), (.46, -.020), (.62, -.024), (.78, -.012), (.91, .0), (.955, .003), (.99, -.006), (1.07, -.026), (1.15, -.048), (1.25, -.08)],
    nose=[(.21, 2.10), (.34, 2.22), (.48, 2.265), (.68, 2.285), (.86, 2.28), (.97, 2.25), (1.07, 2.12)], round_f=.28,
    tail=[(.21, -2.12), (.34, -2.25), (.50, -2.29), (.70, -2.29), (.92, -2.285), (1.10, -2.28), (1.25, -2.27)], round_r=.12,
    roof=[(1.58, .88), (1.26, 1.10), (.92, 1.38), (.62, 1.63), (.40, 1.735), (.10, 1.765), (-.40, 1.765), (-.62, 1.735), (-.73, 1.60), (-.85, 1.34), (-.95, 1.12), (-1.05, .90)],
    cab=.835, lean=.27, cabin=[(-1.0, .97), (-.5, .985), (.1, 1.0), (.5, .985), (1.1, .92)],
    bow_f=.16, bow_r=.05, join=.04,
    rims='six', mirror=(.90, 1.20), plate_f=.56, plate_r=.60, fin=-.25, number='CT 1500', boot=False, glass_roof=None, clad=.16,
    door=.98, pillar=.10, rear_door=-.72, last=-.74, quarter=None, cowl=1.22, cowl_z=1.14, screen_top=1.665, back_low=1.25, back_top=1.62,
    intake=(.33, .50, .62), grille=(.68, .90, .60), lamp=.925, lamp_in=.58, lamp_back=.34, bar=False, badge=.79, tail_lamp=1.00, tail_in=.74, tail_back=.22)

CARS = [SEDAN, HATCH, SUV, COUPE, CITY, VAN, PICKUP]
