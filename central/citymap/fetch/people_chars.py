"""
行人模型的角色表（models 轮）：十个中环晚上常见的人——写字楼装束为主，也有便装、长者与学生样的年轻人。
macros 是 MakeHuman 的体型参数（age 0.5 ≈ 25 岁、0.62 ≈ 40、0.75 ≈ 57、0.86 ≈ 72；weight / muscle / height 0.5 为平均）。
gait 调步态（people_anim.py）：stride 步幅倍率、swing 摆臂倍率、lean 前倾（度）、track 两脚横距（米）。
"""
CHARS = [
    dict(id='m_office', female=False, macros=dict(gender=1.0, age=0.56, weight=0.5, muscle=0.45, height=0.565),
         top=dict(kind='shirt', sleeve='long', tucked=True), bottom=dict(kind='trousers'), hair='side', carry='cross', tags=['office']),
    dict(id='m_suit', female=False, macros=dict(gender=1.0, age=0.66, weight=0.62, muscle=0.45, height=0.585),
         top=dict(kind='jacket', sleeve='long'), bottom=dict(kind='trousers'), hair='short', carry='brief', tags=['office', 'jacket'],
         gait=dict(swing=0.8)),
    dict(id='m_casual', female=False, macros=dict(gender=1.0, age=0.47, weight=0.42, muscle=0.5, height=0.61),
         top=dict(kind='tee', sleeve='short'), bottom=dict(kind='jeans'), hair='short', carry='pack', phone=True, tags=['casual', 'phone', 'short']),
    dict(id='m_elder', female=False, macros=dict(gender=1.0, age=0.86, weight=0.45, muscle=0.3, height=0.54),
         top=dict(kind='polo', sleeve='short', tucked=True), bottom=dict(kind='trousers'), hair='thin', carry='none', grey=True, tags=['elder', 'short'],
         gait=dict(stride=0.82, swing=0.6, lean=9, track=0.1)),
    dict(id='m_heavy', female=False, macros=dict(gender=1.0, age=0.62, weight=0.9, muscle=0.4, height=0.555),
         top=dict(kind='polo', sleeve='short', loose=0.01), bottom=dict(kind='shorts'), hair='short', carry='none', tags=['casual', 'short'],
         gait=dict(stride=0.92, track=0.11, sway=1.4)),
    dict(id='f_skirt', female=True, macros=dict(gender=0.0, age=0.5, weight=0.4, muscle=0.4, height=0.565),
         top=dict(kind='blouse', sleeve='three', tucked=True, vneck=True, v_angle=17), bottom=dict(kind='skirt'), hair='long', carry='tote', tags=['office', 'skirt']),
    dict(id='f_office', female=True, macros=dict(gender=0.0, age=0.6, weight=0.5, muscle=0.4, height=0.58),
         top=dict(kind='jacket', sleeve='long'), bottom=dict(kind='trousers'), hair='bob', carry='tote', tags=['office', 'jacket']),
    dict(id='f_casual', female=True, macros=dict(gender=0.0, age=0.46, weight=0.4, muscle=0.45, height=0.625),
         top=dict(kind='tee', sleeve='short'), bottom=dict(kind='jeans'), hair='pony', carry='pack', phone=True, tags=['casual', 'phone', 'short']),
    dict(id='f_elder', female=True, macros=dict(gender=0.0, age=0.84, weight=0.6, muscle=0.3, height=0.54),
         top=dict(kind='blouse', sleeve='three', loose=0.014, hem_drop=0.07), bottom=dict(kind='trousers'), hair='perm', carry='shop', grey=True, tags=['elder'],
         gait=dict(stride=0.8, swing=0.55, lean=8, track=0.1)),
    dict(id='f_dress', female=True, macros=dict(gender=0.0, age=0.52, weight=0.45, muscle=0.4, height=0.59),
         top=dict(kind='dress', sleeve='cap', neck_drop=0.022), bottom=dict(kind='dress', hem=0.05), hair='long', carry='cross', tags=['casual', 'skirt', 'short']),
]
