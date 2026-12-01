import sys, numpy as np, onnxruntime as ort
from PIL import Image
model, src, out = sys.argv[1:4]
im = Image.open(src).convert('RGB'); W, H = im.size
s = 518 / min(W, H); w = max(14, round(W * s / 14) * 14); h = max(14, round(H * s / 14) * 14)
x = np.asarray(im.resize((w, h), Image.BICUBIC), np.float32) / 255
x = ((x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).transpose(2, 0, 1)[None].astype(np.float32)
so = ort.SessionOptions(); so.intra_op_num_threads = 2
sess = ort.InferenceSession(model, so, providers=['CPUExecutionProvider'])
d = sess.run(None, {sess.get_inputs()[0].name: x})[0].squeeze()
d = (d - d.min()) / (d.max() - d.min() + 1e-9)   # 1 = 近
np.save(out + '.npy', d.astype(np.float32))
Image.fromarray((d * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC).save(out + '.png')
print(src, d.shape, 'p5/p50/p95', np.percentile(d, [5, 50, 95]).round(3))
