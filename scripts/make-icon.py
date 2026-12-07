"""Genera el icono base de Tero (1024x1024) para luego usar `tauri icon`."""
from PIL import Image, ImageDraw

S = 1024
SS = 4  # supersampling para bordes suaves
W = S * SS

img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# Fondo con degradado vertical azul (estilo iOS plano).
top = (10, 132, 255)
bottom = (0, 82, 204)
grad = Image.new("RGB", (1, W))
for y in range(W):
    t = y / (W - 1)
    grad.putpixel(
        (0, y),
        (
            round(top[0] + (bottom[0] - top[0]) * t),
            round(top[1] + (bottom[1] - top[1]) * t),
            round(top[2] + (bottom[2] - top[2]) * t),
        ),
    )
grad = grad.resize((W, W))

# Máscara de cuadrado redondeado.
mask = Image.new("L", (W, W), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, W - 1, W - 1], radius=int(W * 0.225), fill=255)
img.paste(grad, (0, 0), mask)

draw = ImageDraw.Draw(img)

# Brillo sutil en la parte superior.
glow = Image.new("RGBA", (W, W), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse(
    [-int(W * 0.25), -int(W * 0.55), int(W * 1.25), int(W * 0.35)],
    fill=(255, 255, 255, 26),
)
img = Image.alpha_composite(img, Image.composite(glow, Image.new("RGBA", (W, W), (0, 0, 0, 0)), mask))

draw = ImageDraw.Draw(img)

# Símbolo de terminal: chevron ">" + línea.
stroke = int(W * 0.058)
white = (255, 255, 255, 255)

cx, cy = int(W * 0.5), int(W * 0.5)
# Chevron
p1 = (int(W * 0.30), int(W * 0.34))
p2 = (int(W * 0.47), cy)
p3 = (int(W * 0.30), int(W * 0.66))
draw.line([p1, p2, p3], fill=white, width=stroke, joint="curve")
# Punta redondeada del chevron
for p in (p1, p2, p3):
    r = stroke // 2
    draw.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=white)

# Guion bajo
u0 = (int(W * 0.545), int(W * 0.655))
u1 = (int(W * 0.725), int(W * 0.655))
draw.line([u0, u1], fill=white, width=stroke)
for p in (u0, u1):
    r = stroke // 2
    draw.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=white)

img = img.resize((S, S), Image.LANCZOS)
img.save("src-tauri/icon-source.png")
print("Icono creado: src-tauri/icon-source.png")
