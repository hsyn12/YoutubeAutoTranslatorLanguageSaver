import os
import sys

try:
    from PIL import Image, ImageDraw
except ImportError:
    print("Pillow not found, installing it...")
    import subprocess
    subprocess.check_call([sys.executable, "-m", "pip", "install", "Pillow"])
    from PIL import Image, ImageDraw

def create_icon(size):
    # Create an image with transparent background
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    
    # Coordinates scaling factor
    scale = size / 128.0
    
    # Draw red rounded rectangle (YouTube play button shape)
    x0, y0 = 10 * scale, 24 * scale
    x1, y1 = 118 * scale, 104 * scale
    radius = 20 * scale
    
    # Draw rounded rect
    draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=(239, 35, 60, 255)) # Sleek vibrant red
    
    # Draw white triangle (play symbol)
    p1 = (50 * scale, 44 * scale)
    p2 = (50 * scale, 84 * scale)
    p3 = (86 * scale, 64 * scale)
    draw.polygon([p1, p2, p3], fill=(255, 255, 255, 255))
    
    # Draw a small blue/teal translation badge in bottom-right corner
    bx0, by0 = 76 * scale, 76 * scale
    bx1, by1 = 124 * scale, 124 * scale
    draw.ellipse([bx0, by0, bx1, by1], fill=(0, 180, 216, 255), outline=(255, 255, 255, 255), width=max(1, int(2 * scale)))
    
    # Draw a simple white 'T' (for translation/text) in the badge
    tx = 100 * scale
    ty = 100 * scale
    tr = 12 * scale
    
    # Horizontal line of T
    draw.line([(tx - tr/2, ty - tr/2), (tx + tr/2, ty - tr/2)], fill=(255, 255, 255, 255), width=max(1, int(2 * scale)))
    # Vertical line of T
    draw.line([(tx, ty - tr/2), (tx, ty + tr/2)], fill=(255, 255, 255, 255), width=max(1, int(2 * scale)))
    
    return img

os.makedirs("icons", exist_ok=True)
for size in [16, 48, 128]:
    img = create_icon(size)
    img.save(f"icons/icon{size}.png")
    print(f"Generated icons/icon{size}.png")
