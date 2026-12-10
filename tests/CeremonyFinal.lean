import SafeVote.Format2.CeremonyFinal

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Cbor SafeVote.Format2.CeremonyFinal

-- Public fixture from independent Node 26 crypto and CBOR. An ephemeral
-- guardian 2 record key signed [2, 0x22 × 32, g^13, g^7] under H_D for
-- definition digest 0x11 × 32. No private key is part of this fixture.
private def keyBase64 : String := String.join [
  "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"]

private def signatureBase64 : String := String.join [
  "Tgb2fuOEzmi+bS7+zpOCAYtFeiWyDPoVU7bH3ywx5Fna0wUwYkouLfJ/YStrbSTfnURC+pcqCNGxNdt02pmgkdFmjEi/k16URwfHB8k8iyt1",
  "C4s7H7PMaqTjk3CDvAn/mftYk10E5+sIsDn/MV2gRmzm9ynzooJfHOGWUmDql9Kw8tTUsBntR2K5hHRtJxkD9g9mMDINMDDaXQEzihF11XAA",
  "6l2Js+pfsNxT/WPLvul1Y9NtsbmbUVsXZ9NYgzFdxUymu2luzsGZYIkM8irRwAtorG3p4dSTBeRJ1DSw0KPnNUVUmHLs4DCeHOjUJlKNmhBk",
  "lq3xvQlTX3TsSNNQxVkb5Zn6547nOL9BoTgxzZ+TMHRMkx3UuG7odV9L1qVqf0uhSiMBBdsEjef+HvHJJU5ZDTdTVtb96Dr2Vh4LHtZR1Ocp",
  "wUoyx1rbH8ZEj/+taZP/IrUURqwsTQV2bgRs0GiyIKw0tGjBqOhzbAC4lhUOnVoK2py6zaOCPM+ttohGUc9oPk06NP+MyIesmlDS9Y/wZQlI",
  "yihUsGRfjtUe7fciWOq3SLLYrumT474bvqxzX2dT3dqm7fjhJQa7efAzeSG6XxAqRuEvxE6SaXBwA23PrVdhbq1m2joxOwE6poCnhgN1N1bz",
  "yWrxqMpmt4nrMw9BZK8Fkc8BWWOF+rgMLNdotBjQiaxIwV7H3Y1GoRVJl5qlbZ5KvTyRBu5fNq9JSXCBr4kZ2QlQzoA9vdpB1033Yt8Ia/Xl",
  "EA5dB1trlEMYpjOIaXAaAhvjx64zfkC2aG6P49GArX16T+hWJkUkounM1wioHJHaBv7ITY78wHupc78X+Gs8YzVi/nw/HHwPYh/89KeYFJqd",
  "6BoThCHFjshgPfjUbyxYiBWSUjgMzOG5uXXV+H4hXjfvJtHOzYT0hMKOIdC3MQcop8xTN1cSr12oLkp+v6yWsokvKsHLm6FC7uWAcOthVdkq",
  "K0ZYednKNeYFe1S5jSciDfSvot9fpjUO/yzxIrrxcVmxePiiQK7v32C18TALDnPJsmi9eyd0KFm9TRhnjah3KuvsgjOXMJyJOgGkfD1NHjAc",
  "CJit5aKseXBPAu4rKDKVwQyaPvCxij75iYdGfcM8ZInF4IH+tcEMLX+3DwHKGsc7X5wNAyS2bPwLtaA8u6rb9d12TViGz+PyYVHgWYlLlc9y",
  "y+BvfN6OrGcyZwx948B8+aVe9GYxZztdphLBMw16Cw/zdEAj2eAj9mVTlTUmCsfdEBpe2x4hYjWbLoVvfHUaGPCv12Sk70+mzEreQZraf0Zp",
  "ljPOtCPpaK5rWGKfftM8wJ9BG3ZV6XPU0e4WSpVF466VYJlLBRQNffu5cXouhtTTl58Xpyhy9cJ3ETDsU63iwB6Xn4OVk5ind4deaeXdz3CY",
  "U4esHuEM8/8gTwOPNyioYopFB/vTJ/e/gy2w+me1yRcEtESZ0uP/KV7XQWRhrvl6VGB2+b2+wytW0qZk8ZQw3Y5kPJ4JaINGSJIWiIc+yKpQ",
  "2DwCiTMDyxOo4GoPzUxX7EQ5dK9qF1ooQlgSvdTs8GFnGjcNeK0S0a7okWN5HbQDQbwbN7NjvRx5zczXXASQyKKyL6+M8jx0uk1LTOppPQoC",
  "RgZs0Sxkr2xLc3B59u8HQM2yZIfdlMqtsd8eQso3NIqSEDax6FLxqp8y/jv08RqKOxvW8bf0wOLJMK744WDOL1K+QD4Z2oX3GFrHD9OdkLhp",
  "4j4t9YuHMTzt9azltyxFmc/jgZV2yplikgC5lqjxFY5XF/To/aZutQpGM6ChOth5+CkDoSWhv2jU+U+/dnyjv6jvg70cyGimwkYokPN44Elu",
  "8/hafH5q9niKbTikrKGoNW49XIovlG1I5FJZ3E2cBSKZLr8P+HTiQYjSPJhJ8zi7/5KhnoLDDUPzMVM0EKbZjwWnLWd/8rD2xaWkBLT+TaCs",
  "USj6dSa+XUInZE9EnHwHpSaXhcEG2WZ+YedinOgvRrThM2l3oEa2Y9FotiEIzJ+nlfh4hFzAREvY3yf9AFrP41xrbL4soWeuZSoa98/cVy90",
  "u3//xMPNjZIo+kFGAqxulFHd2VAWws+DMtyTfTqGOrbIHANk+Pw0hfwxVkyx3TL4+c3sibQkAbEVUVEaDrG1QIkqAWqsQZPUm/GBjsl+Vi6I",
  "gjZlFkyj0dHhIGCK4zJuJWjlbCr4pzwEJgw8atzCFG4CLFWKFQO0Jodiw28n6STB4caU44OBg05prCDeLqOPKcerhJ/soxHKUq+82z7/K/iU",
  "46xk5AvH0u6Lhpg1RNMS1SGIUmcu/ZDfUY2LzqRTqFs+d1UAenS5adtmDAYgulrSAfJZ9imk0WlLMc2dpOIZ1ufl330Zjzm0CmzbuRCrZ7Lh",
  "mLS/OgN/CcX32xtLbFjvv3xFC/w17ptSa864NRDc7NDz8DBteh8NuR1Kf/npiraKwS9M8odk9nXzf3JnuL9O1/HPyFoZ+TtkfIvjvwXWgKcH",
  "j6MLrydSob9RbQIhl9GK28+GBBLFlZIDfce3X1nGKrZRCJ75qC77VC6qEiSYYpOGD2JN/4t47apHXheK4DpWjxaNwsd25+bmMs8aV0XSOCY9",
  "iSeycj0tOHPT0JiQy54cxDOH8dhT8uEgE2P66TBwgQJNplei3lCw3uekoW5faDsaCpFKtWx7/ZxkuRpUDleqe1XXibe5jz69YzKkQ38sMsIc",
  "d/Bjk9UyF4oLetV1KCF59e6emfddJutczRC2xm4w61/rvX1sVeOodoOc/BCZf022uSEuPJPcgPv1vWuhs7d0OtI6Tm3JJvd1UzojZo7tQdzT",
  "T7BqQuhSPD7mbOmySQeqPbevi/xRDui2fhA50qCLrkhJLYPtMlhW8N45AwDpmo9qY3ePXu0bicG0PwrC5ovpd6crPMxtXfmvz8m02otlKOF2",
  "iqfk/IlxrXoqwHiv8FTCLtIhZ8wF0yqu12kVaxEEXEipcZpVoQSMp2P3J6wgeWpbT6ZVxM4Cz4Llgs4U8m9hI83IsKPTVR3nqpR6UUz/ibrp",
  "GezxMCAiX5loGG4PdxErfb1Iy0SFjUNTk1eFlQBsvlzQDQI1MIOoiDSvEnTomcfUtkSrWCDHAvNR5DVpYfseIuhZjb0LNk9JaI6Rskf1XQcA",
  "RWgGYByqpKJS+fgHZniK36CPPVF7Vau3JJUkdrWC+eVZ32QyxefhGnh3LxRuqT7rccZOdEqeUYy16YWTVR91AGVM7hHexRgUT1/ENMHJxtkL",
  "KFl1Lh813VGQse2/H2C9lB0aT+vnmrYEdFgj2siQ6K8AQgHulaMbUfGw8DQHPy8fx/cu9uiz8Y8YmlJDrtQdPsqYAngmGOcwSKdjvmcIVsiP",
  "k8D7M/oG++oJQFIgoBEK7zi6cQQ33xStiLMy6deuq7o1YRWWTIkRpbuDrDMUrBY4g4YVJJYdkcQ61+t8YM6GK33bJ+QBjEPF0+A7c9O1kHQ7",
  "y1hVKAdGPSxp7cNuUsTwxuaaQ+a41UfGIawiR5qAKEKJcwGl82lDL0SMPOq3wdmgJAsyAf4MXAfqtHqHukWPszI4+n4Sz5Iae4kgd4epo+8F",
  "Aik5rCQb4Sn3hNqxVG+IU6sS4+oS1vf5z6UgZ1f0mOsFGsovQNzHJI1+EvGjqwE4DC1yYyBo0+o8nnDf59PpYNSQpTg9fLYFd99jPujUfv36",
  "x9UNV2wmRMajlUR8G/3JMisprlM4DOKj/lHSLAqP5kw/eSv//UmgvynxXhCiFje9riadN+BLVwYibEG2JEKs7pudZBMNUSwUnGPckaOrkihF",
  "a65ZjP9aj0SGZehnMn7iyRhaav2j9D1RLunNli2mrVT9Cb4ouQu4iRF/qXqkWb8AOrwGyCOVuacfjd/J/B4rUUyEYV23gjaWACGekLk/bgjs",
  "Pc+QuSLOKOfxvhNmgviEdu2RpBOCPeE7pUG5afky7OR8o7VgD947C3Oy5+5q3rib8itYPNNt1leyQusJTUwlN6azlAjwk1wvWjktxn1zVkFb",
  "PmzTHkpUDTX56ai1WmOeQnn7xyS8u+OtX2vHTXPpFOEfjAWC3ujKwJb5a0PknZAA2xzlsbrieAj8XKR9LA8CWQq/KehS26tp070JBV6DIszi",
  "fmoukN2RRyipJiFKY9Rq52b+VbgidmAlJ7zmll5CgAxvWwoDmk+dsSu/ImUTJ5t3ogzbBmU7WFNxSfLnKXeZRlV76McTTmM5HHYlYDtY/p9D",
  "VdqMxMiAVOn3LKEn57cJmwIPgvzn2cDmUkKOezuwmgNXwwmM8jAdCLa1i6f39Xs+rS/zIycVC4dh0emQ09wnJ3GsFrWd6/uJYSGQrhU4ma+x",
  "RUKvHZcmbd8oOWVzf426xOf6KEVQU+XtT2zk5fiGo8cQGyI5oaawwNDrEj2l4+wAAAAAAAAAAAAAAAAAAAAAChAVGCInHFXpVJWkoFGLSK6x",
  "EhfiC//YF0Ubu6rHPVh8rvKnyOA2SSGMHhp3xwIPc3/Qygb7kdJdA/1+aFqZXwPiaXvKW62AhznnIItQFcUlyCjyeqh430rw1UUsb/bShkOI",
  "ZzqRG7gQyLfdc4P67wO592PcD1Q0qxWZhQCCVr0fXRn9elOQN/KK0urPhWFOJSlGNJKUHhq76+j+2MJnXzlkvZMBQT9+BtN8OD8GvHKLP0Pc",
  "HTNof3VDoVgkQzMnPogFfG7TgQ27bOuD1s163U6pfR82IMM+kS5ajY8yZwpOBcEFaxczPhbC0XoX5WeL+xanxrLwoh3pimrjD9Qy+K44nBSp",
  "0pjkbuWADE42EFXFgE032Zku6gke+sECFgikSgy5w/od8AQpzbW+gMOGFOTsj+8hbfoU1t1xA+nBpvfBlsDK5XSXn6U2IsYwvNTbTsCw4hR/",
  "R8u9BtlYC+q9Btg7tjypm1Aao/iiHyOmcLlPpisz69FxYhRlRzJakshcCpvGeUMZ++raOQW4LGnh4Qrr+QfQMyaBsg4pVfx5YwBa3b/scCrS",
  "yXn2M4itUm5mdfv3zBiz+t6BFw3I6p88QpVs4UvTMWGoKQ/hq2oK3nW539WNdQ71s3S+dsbOYoY1XeNCf0CaJlQIIo6EnyHQKuqnePhQwh2K",
  "kE62t+daiWHVRPQONmTpcRTW2f9WpjsjlTkf8oFUAbr+71VG8/dshI0jeW9gI5h/5YFFqImQrj2IDYRRDYEsv2aERafa3PuaAC0dmPDmqZCD",
  "upAxQIt5cDN8OxbF44mCeA2EmUc2E72ey9SOvtMpQpcGraCqS9GF/5h3L/CmH5lC4CDE/2e/zHJgJRlNEvK6S4rqbkdlbEWvA4H2aS6D4BSy",
  "rqc96LNWVzTOCNOoFKhf+28pzT0c1Tco1g0xTIVfUymeexy1X1nOTigZ/Db7YNFas6WL4xe74cuyfzu2ANmHYQkOXXq8C5n3H4Ab01HB27bk",
  "Wv4ZrnbdZqk2lkKt5YEUeeTip3ikMPgiRNADnyBisuaj4umR5zjkfOEjGhSuwaLDfZ/Ksy3nYSHVbHhkP2sqlGPIxUm9Xq3ejT3nlea/IlaK",
  "VY95rrU/V344Fr4oczKFMsBFSWypSH6PnZ3tYrI1o5MRkqwHmdPnTGhMSye3QlGaQ2MiLTRiCbtS4iuV0G0hGEUTrPJJCYbpyRStFD8AJ1b8",
  "cSAVhovHudpV63zg7O8lBXARn31zLZO38jRy+OZqbW9zMB8FGpiBk47C5cvyyz3otb0fBOy3aoyvDilMtioN93DjHfJWI89S+NQbyRNPAWnh",
  "WijqxudWEvb6qiMHQ7HCFR87uu4CXBv5e+7JzXwMHRs4xDwY8ltZ5yafRizljw6wPCLAHN+qhV+QMb1SVUNc/TTA38OAoqnJvujCzIC8Bmjo",
  "OhoYGWMZs5C9RIYS5kgd3CcoqZ5MV2w/dAb901ODwnAtW8+nJ2L22NcUtjJM9ULFiqZPTujq7OeXDcfrXZookGZLT6LuB03F0IPI7zzyvb5s",
  "3/9J/1SC/xzXsQtLuCdG8xmWhe3VEb/O5gSHObYag+TzXtUaR2WRG4zhSMw5TGRTiWLkP7wvETcAVtW8RrXmbrvTjIrtLOw38s7Wc3FER6+4",
  "U+5zpTCiCmrUfmCbLJzMnNZHehqMdcHVYA/Qu4746jMKAVwihnqlDRU4f1IN1uxqIc0BfiTOy69Er8p1kXUCfyKDPKmi0luk1FaOq0+haY1y",
  "MByZs73Rx7eoIZ0ZDnZ0qqkT0oajkLdcQSZfL9QvjIvUUw3CHr8Qz6+biIzETqEz1JFQBH5ajPcosmq9OUgVaq9F2ynNn7LHoEJbEPfbn1ay",
  "Y4qewBJnde1SXgesAQCfuDE8+APlA4a0uRVG5QI6fSQCLVGfEQxRIsM+EqxklIqKLFfHGmWEXUU3mjxKlgCfFGbk8C3ystddBJb07a5bou/S",
  "8VamY1KLtwUkCSNf6h2upcsNBg4ObMYizABjykTi4TT8ILsotdyfc26gRYWAjiZsrGj0fEqaYzmeIhtktJlDzgm3bJYvOPvz8QD/IvThpr/B",
  "tqQFS9pg+rrwrm0dQLE0ixauRzAOkHx1t3Wj1Yj9OJMY9lJHdc9XN9Zes2/3UF9kbfm+y+mV+aOnm3Ujs/sWirCBOMztaBlzOSTWPEyEI7kv",
  "L679QAR3peo+l8HEtepwclQHUDh2qreNhj9tFyM9QW2Fq6oDOsZ1IKsVKMKiGn3mwE+L+pScqvDXzIWg+fAOrULsWpHVelMYv1pCbUoifLHY",
  "5ndCSSm3cF00QZL6QKUZT1uxG6hPX/qixdG8+NZF/AxYk79NpivPVYFB4RCHqQ07RHa1Aw0Nv91wMjcdn68aVVvdc31GJUvxuuf3BJNYdHPO",
  "AGzd7kQPgCnWETBnXDbbEescnGQ0+0VNhXLci1W/2S1YC9LYTYX9SdFf7Kovb65FgRObdWxAu+IAydXM7cdcMWpJonvbeOjfFXgqe0K1ESRc",
  "WQkHR3SfweLX/hFcfxI7yl57NzSO+HRaMrbSvIgaZBX/OIoAodIjafHOvrYCG9kb8RhUaJN0wgp/bJvmWHfpRlSEkJGqKytncFvwRkiUxlVU",
  "meBnJQjf4zxsIkeHLl/Tg2hUq134iJKkoO9KdVg2WltxjuenKKPaI6Y3tnsETuoJFPZ8QoQ5r5jmCCTuZsTjmuLa4aP8oPQzz90S0tQT+Mwc",
  "jtd4JGKLQ6lwMu22IJsGfTvau+X95eqktMSsxkG14R58VxL4SDzKVuWKj493jBhxbynanISQ98lKZTlQk02UWu1I9kyDCH9aDQZfCiUFsYle",
  "y3gV1VHRyltih0wBj/4vcMyrqJphqd8iXUzKGXNDtdWW+cakNoetg70qz8zRWxmrP1lYSKH+KuUwser0xevl3Io2+fHCIFTf/FkZE7H7itdO",
  "6927Ql80/g9MZyyzYpYQdmvgUNKz/cxj1eZbepBOSMOkgXNUQVVpE5xnJZm9ZAHIG2wSC139ytAqjinh4p8N6CXOzRQOJtEjC7nnotLCgQn4",
  "8Fxp/AqqZL+zZWddphVjFSFKwPzzxAMmbFMmEZ6530VTD/Q0pYOsU183wPYHL835Q3q+t+Mq8UF2Sk5dHPtlyq0ck5q6XVxMlIcsn0Fk857E",
  "VkH7gRyuNZ7SgCBhKnU4l5G2e922v1cAxGHjTQxm7vg6WD+Wi59RTTeDL69jVl8Naz4keCFkHdkDGCM8BTEZJiF/9nb99q3vnr5MgvGfjg+b",
  "aUVsq4HDjxa66RSCtg9KC21K76TzMe8LGXn+eUuUDhLpIzcWSlQebo221xQQKbELVM2P0NbTTHJ+Qqd4K6EThKErMFgKJ29JAKvySvp35CXC",
  "ja1lL/b/h4rdFb3rfn8ZJJ3MTnLPI6/w2OmF6XTb3l25ytAIgzqcxd6jeIkjlGgA8EADOamjvpKt/gFk9zlyUL4HEFRAfVR6ahxIor+pECLq",
  "hC1NGCS7PnLgf4RdxxSR2sQnG7XmI3Gc/+QUxJDcuJwFtww4a+1LNDRJWci/btMoBJWXedKKWIffKHTSIf/FNwS4NPHUrToTjtVi7cjTAv+o",
  "jlhNf4ezxw5jPwPPfJ4WNP20X2Zvq0HaMUs68c/YruaHcyJJbEjtTmqgvcTI6BwOTBBt9MA+DHg0z6PkX+p0REWKGgFD8TeNesU8MlBKKuZj",
  "V0+LQZBy3MwIwhIEpGMAnlhPLxtoqHuKB4Iq5/OhcFEdTEWiTeS7sNycePANk+14Tp7bRnDCie3LlpzPdxVt/PKFvuIV1ix9nQ8QlI7ABePS",
  "M9IAPgSh8lgV1ljTRYOWGYR+sJu/yZDp2YNLHEHfQhWwPV0jFrN0c2cwWx/eopli4e88roQg8kQ9x1DrExDNhsFmwRr5sVCYTs687DCh1Rnp",
  "fUrznYpH5rsJ002Ef4NZ2+xD9cnyfvnG0u/2RihEUG8abT5GUtY3t5FuZyBNp2LwajuUI9lUBb1va6iYnekB9dCeYYpIEiRCN/M09wC9AxLs",
  "aebKq3YZr47wOq3tTmr0f3mFujmpyljQc7WCgTaNhHqnwNfE/kZQKTq9b7IlNqVvWE8kYap/qRWKHhZfBo0wnEV/uwynCk+FKiEuhOXZcqSx",
  "0g8aUDjo2kLydPsuTbyR2aZXNiZykmZzb9M9pb4ATZh8QfpAPnnZqYo4x2/CKt7uEzeMQwIju+dhWfumJskkub2+OUhWruqoi4s1r0j+PWKe",
  "WYjrdV7iLlxowryKK+5A1aUoMe2588G9TWkKu8P+DjaIg0uzg48L9VJaqSa5gO0BHX45kyPuejOeXJwU6gjMGjpbE3vTSb6rPJ0V8QNrB1jX",
  "teYobWJFoRJewfvodMIBEr6SEstEjs+9qgv+zf/YSE7LFu774MH55UrAj9oEr/LFU8yEtAGndP+zpVbLYIR09rAuMoJi2Gn4jvX/0SwdDsz+",
  "/j7qWfbbvabm1YHQssKu5eRpHEm/Na8JgheO8TQJ+Ngb3bWIdsKrxsIr3hUcvCLLU/HJa1mF97kNE7fy7dryemuQTo5HR+3OsGx0VKac7mQ8",
  "ebl519TzSCsQXglnYqUn4Ev6I/bSxgFA1OWUn3uoNEyk7ygGkdHKyVwFbfYmebcG37Yrp8DrGy2BXOgmCTyX2n9U16APsJ4t0usUgSJsz9i7",
  "jNHnXYY1XFjiDIBNiPIFUxApgIIEYSPeaUvHY3cm3hk9oQsSuCJQ5pUZ1SwPyxHj6eQT2maEFbInNn20HnjWNxZrZYuqjCAnp3yWU67vBWwQ",
  "mYQxh6MX2tWwGfCzLyP7pbelFScpIrE/mlVqzPCMfYSf822C4akYeY+SkdoT4DtkLBbjkgKPRiav9+V3ZiYXIcB4uq1y2iC5JJHAFkMV8ieV",
  "+3/kYkXPb6PkxnDvSunXYM0ZvcRl+6NNsELtb2DEQrOEHuGaKK6lSqgkGp37p6b+YbV5EH5UGkonnZTu5Qz623zm45CFifrVyEeJ7UP/NY9F",
  "V4aDPb3xSNWpfi3QwDwUjPhgG6iNWm4322xXJNhs+nZRzFa7nMPjmzNjtLW34y2kwej4gw3e8My7ufSuSIkrG36jq5EFjWKuPAKfBraNwBVM",
  "7tdM+W/6hIHGjSanhUQ0f08D9wArH1mCLJxWfk3NPAVjbdxJJOGIwsuE+EV87Db4Pk9QYFC7JHCOL+Hse5ZAPYd7vkEw8cn0ApJsDYMJSMiW",
  "avgA5/aDSP4P7eBfrloJSkhvBtPQC5yK6x73xc4jim+b2epoykthhGGSl+kIJ7uBZIcUk0k60RRfrNbh62Ib7IqgMOyunGYsQJEcUwrAeeiS",
  "VypuxRIudlL7JnV9r9aN0a1Kn1SPE3GMavwoSWkH+0+Ec08phuK6pXbTFVpOoDiwTTWe3B8aqFuNqkc7k/ux8kq8YHNFN7906SwodQnvcBrA",
  "v+ojXT5jS3EAieeY7H/SVCYrPocE/Jxk+pfi+5O5B8CfYqGuajMkQezkPfh8vnGvYFhL9xmifevMOBqVz+1eCxIAS3s2avr2OoQSsYI1dDth",
  "NMKP+hHDnblRiut0oErqg3PfnvtoENIAPQaURx6bFjGN6LtO4NZW5pJ/BAp2KtBd/kvJsDAWM5k0eNzkb2dhRIWZmIhFVuqYIUOnD9oABUt0",
  "UrXEvaACVwsgSWbn8YawfTzw1gxGp4EzqgviovKVIFoAJ6uH5M7eTj2pUAudYNy1J/usnUgW0s9op2ca3/Br81YqBFIno2YJxDoK7HAZSlDn",
  "yo3Tt31oTbK73vqyz/y2qxcyRtRI4zBlXaFu8Hr2Ep3q8tDGB69wUhTl3rQL/rvjljG4bCWpwPyX4EyrMkAxFjymfzDJ3RZrn/kD5LPWMzte",
  "QWLDui90HPYntUt2LYu2Q3JzyfPIsUSpiYIhp3iUrKtWEZM3crP0qw8FVPprmXZ99BvKCZixdve04Ulp0PT7OWordtoYDlZwXSK3A7DY5NT9",
  "AM+V5nRv5NG3Xc2MGG+q24AWSNdOZN3mjd/KXGbGhuu5FSxCx6PFTNm+fTkRxcKlYTDrKOAsCbs+o8scd+eOz87dpdWW0jpQFgOjVYOCbVbm",
  "XhL3oBOexgw4kzsCxzG2GXLJ7GDoVRohA+AnMlxI+DUIK40cvnZQY5wrKQNWPQGU7GRuxBmCFeG2XOup28UvIKcGuEd4zIK20AakZelhQAxO",
  "+wQjUo9FdxdWVlXvkKpfdQxVlyBETL/zQ6eXLORw/hQiSEAD7ZFcBQX0b18e3Uje50YbpQ3W3UVinVhAnU9izTq7hxe2zIUOJxk0Kxap1BXK",
  "YXewcvzuN7ERhvYgEIydvcCspfwfKeQ0HQbPVFnrpfSelyaGBz1xd5hnDWXHwvMLTQc+IRVu/9dqp+7EBg5DevkK1Oywwk6nXg0kJS9IPjX9",
  "Z5iA218NzSG0I51Pwf++Xnp1gTL5yFsBq5JKgogEGRF4iMY1r2E/lvxBzs6FNC8B+NYSWxkY4RmWTGhB7CbPmJmBqENF3ygl6f/0Fi31Yn04",
  "m6Z/1Xk4dQo2fbfGemmBU4ppvIv8VEtPHkqpB4Ugabt5mYcoNHK/TPtfN3eD2RHL2Rl8x7PwUP6FB2Q3WK+mjUif7XlfwkqdMwnOiOlkFHY+",
  "flPvbvhaoVukyexVkiPvSryVdBa9+kjJLV8wzhShr0OpBzqAJzwB9ft27vl69v5TWGlPK9zDTB+0ncFiFM07NpC951doQxwv0iVyINuWZlNr",
  "LLoh97nOT9hAuOnLAWCbdNRFnXKqa5bx0A3T8p0+NdTRhLt3Nz6mJyzK87gb7Q/9J/WCvEXsL0Kp0ys5NULOxQJd/v6fe1ioCvqK1mOw1Gf0",
  "GHXmd6ozbmmLlgr/6RLBScWPO1cxwfSXzVLcwhtQk+fVXPEtKNXwqkDI8CedoYQun3698WaBxlScInEZr+Qf/GDRut3g0z8Pudd00rd1ZMf7",
  "+XSfkk+vuMaGaF2HWORaipePvQ+4GfSs4Zq+Wv1cc/ZDkZp/m+QxUZhPTFTZxKjEHRx+XJkdNPsB91HEP0eHnUyjbVgFLo97fjVIc5wzgrOP",
  "UpyhayJ70d7JAwe/vkA8RdCpBWEwQIDBrpeL9OPDjqOeRk5dK/D14Xft8tnjTyTptWJ+fUk+JDI+y2LXVe2bFrbXb3mu/Nje3kkhIZXE1NNN",
  "KrFJTjO0Mqa/3VnpmJmBK4XPJjBJ6zChuLkg6XxilC9InwifhF/jANiaTiFHuXYoA+9tz+Z4ueAYZ3MwKxMQagfdBPvj7T4ZyFmCCglehbWe",
  "b3DJueYDlvQf7j8j6kqipBaboCTB8ZbPY4EVrk2oYEK2vqMlkGRnwTSjkbal12CLBr6HkNLLM5oke+yEIcdrt8niV7xFNSrGpMCs6QLe9TMH",
  "Xuk2jMz530QIF10P/v3c6kGEw4iSPXzyI7WpI6rPJ+7jcymcQQq202BVsDcUD6sHn8cJPFoORvb3ok3XKRlWRLbhVKEl1BqDRWrQpRqLpzIf",
  "A0KC5J+Hyb3hCHLG8BtHg/KObihQsZVzXHAwlrmmzkxkSi2VcVGqW6DvQid65yIXPbdomVAxfQTFzbarD/3u9BAyZyu2n4rDQ5Xqk2dSIV3s",
  "j7BHJamJpvWCKphuyPP5to+BPrFhl7f4ysHEjMwBi3U0nsjPjBnkskNH8tvcYB3mnPWlhIRm9zFRG97KZyaLUDfCke4740+pLB0f0jU5lQHg",
  "Gh3gV5VyConjvL/Z3ol1VmKAQ9u6NOaZuwz3vm6ClXZngFANBxipjHIVMc2xs9be0z3jGW4Q25Qoh9AwrYyl5VLXnothbiYQ4IYyeRncmxpk",
  "H1uWlntw7R2jds5kYTw93ZhIFTyb7nUpTwN61ILs26aJPOKptpE0cLRks323dA8RsvsVzJV515aAzFhmQebnVVnfoacxNPQ2W4FwZLXAoiMs",
  "A8S32yAulyGg2FCeJZMJsBN5x0xosSON1MWdc+faM+ZRrF66VZjYWM3Pyl6+1bcp2c/n7jbBMQBigCSp72JSSfQZH6sVgpkac4jJyV6z38t3",
  "F4M+q49TAFBM+Q1Mir3VfTmb5rhSXKGZa22fdx36YoFK0zy6L+BIxyaRHWpLjal6po1StwJ43uIXdLM3Zqoh9tmjL4oe0luwctyMSOnU5sGW",
  "PDaAkJaUgfLyQdClGFuNr/B2+Lu7cwTOWkBWs0CdRzcJLb2rsK7mAkPmfoZFP1ffDtF3dnNJlgTfSON4AkU0/qUQ490Gn9vC2b0KYD0hLEfC",
  "nAfvdZMQMagWdGffuenlXC57zKi43dTbkSVAazfgON7pzcEKidrpzPBg1B/8HNuNzGBwxIWxGEFmYM3ET/1CcovK/kP6eZbpb/ajUGGJY2U3",
  "5Lpyuur0fuQzb7jplldzd6hz78UWtJC0HCme8qKI0n6sPF+/MR6puxLYTVU1XEMl4ZW8+HvPn/QYU2B3sP7A9Scm5ytiaJ8mjN1zXBLwHn6t",
  "E6DQW+300hJhRbfLriHHcQSEu0KdXHCXMzyvv428fjug8g6Y+ZAEuFhBmk+/GVBkWlD00Lp0OI7RC8cU+NGkXHLdrv/zlKxY77oNyBaznqrn",
  "Y4+h7wcfqoL/8WE06DZw4yXxGy0F5QIanP4JEd9ohpWlaRckndZZNZpMTCw/8FJIlmF8Vouv6d+QZWkPWviev+UZa+eJYVaO3bBMKqFrnW3T",
  "MpzfmgZ0D5moc4VsnQIgFxmb1UlsZtEk/uG4/W6X6gdgwfgWkQB3C7h8gwQ95McyXtuTC8j0vLvQm9i8I8hM31m9Z20yBSOJcIx0oKX8rTNG",
  "yIJsalND04sV5WpVZV9t7+2D+cvyrQlX0Jl8SF8NPgjIiHi8SFV4Q2j1hgijd3GsaL8Tk3JhTPfhrvJYKmXEBAlGcMOAkBYXZ0nfAvTTawb7",
  "bd2EDMHaiubf3VIJrxAc27wAOv9YAqWDYFHnqFdNuKeL4PDm/v69pZd6oG/9USUhO/G1E+O7sa6sPX2E8d9yTgjxtjPPpTb5GTIHD4H+fB5k",
  "ITfhC02byw0+ELYK/NkGfa86JjAxYQUGM5mAcTpSNgRV/hQa9CGq6IrU/Lm4UEKV10BmenyhmLafQ0Q32lhch4SQPeLXiEPmhwGEYGSS0U17",
  "PA3n8CqfVOTULF1syFNx+acXVHg8xuTE1G11Jwut0GW9hFB5L5hYGEwEz3dIA6WW5LUX9xiGW4dRgk5ZwG5/riMVZuqDq76rIa14nlV92a7p",
  "PyXu+TZXYJgqZsq/wqkZbUCdAGEeFlAcqxGrcmDlcQkX/uzJupR4CBnKTncnwAtADxlsSG95Ys0w5AEN3EVc8tFNOq+ph1QDk9FfO8xwkSUh",
  "FZeiKqAt8t2J25VDHKotVPs2V7FsYFWPyyfgWrxBkOeFwvMG0zB+86svUY3oSo4z1wAna63QTgpxisiwH0t/uf0NfgNa6P9BogqfkBeqksag",
  "x7cfj180bGNMDRoG3181LEd5Ipfjl58Cu+smtUTE7HdjIxk1iF99OQdcuIebItDnQt5QzvtrMCoLTqJ/6v7FJxut93Hx8xGteKsvuKJ22twp",
  "nr+rBohz1MdE+RmcJT2haACDMax+TU5w6mIg6S4GoGisy/cQKJX6VygWk/uGetq/5+vCuNIfdqiPalZf9VTjeZhJ0egywLWXEUjSd+zs/pIP",
  "mJcFwO3jm8CfJhQ89fzq5FDHS7rTNpbCGpD4t7V8yvb2qRBOyEh/2I8VV8e4GtcqsOHZjtRiAxE7PVNSRhJRH9Hl4Oy1Lm2X9auXSSp+O8mm",
  "k41h38B452F9u09sUY62wXNVOexknc5+AphGGBi5dd/109GFUbO8FNpQ8lTVf+mw+RKcPdFygmDz1bxqnaLV1dfBr2tm41rACAQzvprogcLh",
  "jkRcXZZAFIz14rzKOLrzzOS6qWlsAu7hMjxr+L0256pysyG6MSKkN1rgTHpHNdXCSFyICQ30IFYJtH17ts99SgJB7m/jK5MZDQ1TxWRpzoNK",
  "HHlOlQPOk/+foKfwKmtma97yD5i/q9kYnI3PnPRR6m9Be8QgfpztEQ6q0j+ryKOV7rUFTqEnw2LbQG6ihYQDRAFzq/peyix2I5IQA5K0zt57",
  "4HX//FXYV/vAhed5NIytzwYAKcOHibmUfMRswfgXfaLXvCkop8h8uIkqHvlZXP5LCAJ8QtV3ywh0Sq7R4vAWMPNWrZmD4AIY5wNkQFrfrE/s",
  "kXYJTHsL9eQRO7kyoLUnEYsG5Y1+lO7pEL7tDHNbnyjoJn2ayiGFkW765kYkXG8Z3LZv7SeCmP2of6gkvQq7k6eerfHGoDpBuKTAE/pbv3nw",
  "7xx5EU1wRaCh6ZNuaU7kGh0iX+NZ3Xl2AQsJqcYH7ykWvQPxDW9tqmhhlTb8cEdJJqtJGcguw/KuJvWAkPH1dj9Wkv0pQIt7eOsZ7nrOPubp",
  "i/K8IK3xc9Owc4xMJ49EaLNNFtuMryfMjj/ONKRABvsTh5e33aQWM2t42Iqyq7QkmIzu/PX2NQfhrwgSGu+dXR4wuirZyX1g/PjzVUFt6P5i",
  "gUJxqyIyqcVdRnJuFpW213CYOu5wbY5cskm7gbMgTVP8CVo8axTsLla2BztyHcgwiEcHm/tb6+UGWUAsHyuhGI9393mdZqyvd1iZHbpFXBM5",
  "7cjsMMh8l4PXZW0UShM607WL2sHPmVPwdSAaQfBLrM7lv0JT5ZUzbPWfJxT593OuaPQ1xGu6nzOdob7CjlC2vqn+cFN2FXHgWNRQU1+pwgud",
  "/HmNlHAVgWRraONiGZkgnvA7QfACBFEcmJVBLCPvoAtBOM7xvLQj0VpVoIi6mdGc6+TmCOEodK4Gr+JrSzRLjHbbf8uc2ltr87y7XJPKnE2+",
  "jVxaXfAV3E7zfRXToGK+f7kUOzKlvD3HJXcuTr7bSO0NsfXdnw42dLCc4KBqotMBCY+MY2PWo+HvcOhG6agxNZ3oLR4AB4gKUNEYHQPGFP1h",
  "fogYt1VkxIc0X2pCUt8KSiLNcNktfK9i89AbxOTiFFZ5pF46KCF58+8Th9STObQE+37tOh7bhYRrKNyZ72evZScjpYE6FC9fYL31bOaUCoBc",
  "2Ii5OkXOaDOQTYifMDVZ40gKOdurhGNgYKJAkTaLd5oLyDFc46eXLzmA9aojCGDDI6RPF7c8Rnyf5IxjGmlb9hUgDJxAu0rwFpEaJanRIZ7e",
  "4BS0yoejbiXrabqYlysOq7LHU0XkE5oWb2frfWcyK3pB3nH+f90tS/5wYAuciyCBAOovojWXsRxDryssHAYuMxCq98MS2s7SkaZ6T0C+jY8Q",
  "C8M2kN9ppnkfXqp7Mc5tbba5Sm0SRYVKkE9n1UVUX84ShrKRoFqjVYhb6Ox7s/eYkdHeXhI0aurPLZk0WSYbS41sS40RH0AoCG9QZbRE7tkm",
  "O8Ft4JmjgUnbXUrOIx2lBqttJ1dcxR30T90fBF9FZ9hxn9PsiNwqkQ2AaUak17te9PERb1RWcNU2u1Qs8MdBO1vGP8Uo0u0E7sxL2+Mj6Kvl",
  "a/yJjL+nmUz+czGu9AWkiR9pU1/UGI6DKdHaeNZe86Yf550K26Wye6JlHnd0AgkKNmLKQrDZw7LzKwZ6PR0FoJCeBX69KfUwRMFLGAvMK9B6",
  "a9p2qUqWX9Og6y3bEwHFhXaEBICDiAoL5hSHyDqQ0Gi5vbOPg/ZmUJjT+M1vEhunsEL1qOG3MkmEr2p31mcmZl3LZH4LnP7Z2xRkxSmRdws0",
  "Iit/ognN9N0AM+9ilche7phEALNrMzjtGQo5saX38Nr0RjxwX+ZpRi5EmDBqTXAcaZGI8DMIehjXFAhyyPdhx9XlQgf0Yby1Bl2h88GYRaa7",
  "bPlQZRxfpnO2NYKZiKd4MWCQGbqJUY1QeBhKxsy0LOaB0wyo2Nf+iJeJIaVXssNt4ic0B16JVAjgSMBNK80ch5w8nFxAfrPVak+17WiWw6ps",
  "s4sgJZbih1Wie04jakE26fj9gohxAIRs1zty9Gp9BK4i5ZaQ2gSzZn6kjCkyfnvACjTo+vW1ueG6ozfua85TYSxl8MSbpAyd1JkSjw/DAvtY",
  "thsxpbWjZ113ZW0QjSD3hedp6/ou45a4JPbd7kpTfAdd/c9Y/P4yrQ31aPtd5ntbwdXmv3eH8aKE/59j43LWEdARw5PlXiYJcJXt5/RjGCtw",
  "l1yEFFg7ciBESCAN4rnh7O/3ZrzqapDpAHds1PAU1rpVD1d5TSegCefu8UMj3tOjzxaH/0gIzFUznpgNDGb0Spnece7TQRLE/0nCUa3BjCZg",
  "bWrpEjf5Jz5mBvZM6T8lwKLsvuR9MOOzT220Kn0mNx963EEaZQCJ0GQxwxtHi+zFIJZDprHu/57ZHAFnUDuXChwSxKxngNnB0BUmV6WbKde1",
  "huhAw4zZPALao60fptxTDqFjLrXs/AeHg7WX66jGsuDdHlh+c3UftQ8ngEyC/GwYVEmj30CqtNwz/WPZS5oGcvJACYkx2YsJmLFXpNt3ELQ+",
  "n07oHFPpKfE/zJI7Q8rkhvvVN3FXq5afq7Fl8rsmObPra2IpEoKZTcWHUjsFO6AFpHWarsdMvMrqFxY3eGTQmb1Gvdp3wzr7lP4ER0+RBI4m",
  "TfJIe/VzVYItMdPHFtNQe1wQaortlVUMKakXePu1m/j+77Gp3IjWLq5Z0TFgYEuuZM2WcUk93odzgsMykqzLtTsQBHutsNO8pRj2p/9bktqN",
  "jimASPKRB3BSeZylIqkzg/osT3CSR8NkXuFNZ1Apryjhh7NehLSakSUu4AKsAQukrvSrXW/zPnOuzAALvtP11Y1L3DyTa9TkKBK2BPzdY34e",
  "pndlAFHlxBIXzhUyBbE9O+jS7Q+F3UdmmbTR0985R6f4rVt1IkxZ34EAsP+zk4UcfOBJK1uTiLvDdiv4h1UyMGHxaAujmxEIpSjYSYcmYtOX",
  "msfJ6ZN2eCcSzFfM2eD00uNZgHjPq0Gk1/xMP7bS1Cl2Pez1AYYIigqOqM0jSS6X8E+pp4ZcSlGW3SkeKFZyNU0vPW9lcKIUAXIAiNtWbGZZ",
  "5fVp7peWDXy6KIQyRKFNUBouJkIkZio+nbXKHrt/xfsmSaEdMMG4pKYmWMxSAVndEj34uyBHiqNbPlHO13BB57iMJUaOT3wVfVVLIhgk1PSx",
  "uJUMcuzJZPUCUljvQopKuyxsSV/7uvRlAMA/MAaBrmas44jLby8SPU4BXhbRp+7HYDWpTjYyM7jUyM/026p2lXRPuOYUYegPwBvv41X9d0J5",
  "ZCswlAK6U5m9KlmsmSDd6g84M4fXXd9KQ954CnGRmgeG4m4BTjPuWk+PTBCDlpMFfT1bHn3p+uSm00zf454L/UxpF063+VTkjgu8EMnEUzJp",
  "kN7phhabMLf7YNWOjwJ7yhVdymGES3iU5kih5AvE5wEnausXWhhVLOiJjvCXXTPa9N0Jopq7MDLvweY7A9EiHWuzXiDymfc7bZd2q+qettZ3",
  "HAE9qIyvJPmNJiR5fR2fGm+5Tj+5765zLfwo95xhDKCsUqvb1pcjzS6LOcmpkx9XDXOwklkADIv0nBwSHDyAUlBkN/MLxyWHDfy4gi7ojh/8",
  "73iQvvNqisx3Yr+TTs1vqyKbk4loODsFhkv0L8YhsjI8R6AJk/YhtmjYNIaKXmQig00/deLtnVcN/pIDDBSyylytLhcspFS7l0/JdA9H3AaD",
  "BxIfjRNrVM0jn5ayI5w/rohPakGIda6OSujG62PXYNdf7QnlD+RpWni1CfMXpJoEkEjRsLjwwtcjPGYU0tgedRTfMUEqRg8yxoWJi4ajg5Si",
  "kvWHOdG0HK8vHgOPzDkGIcIaOqcvRkHLbeWq/ZrpOzC2/lTHsNjBLJnBDgkNCjdGujbm7swyTt0VP6N+LYGngk+mZU236R+PoyCquQT0aux+",
  "m2J125QZ0uRM5RzHtlR1PIRpae8kFmPzZVs+bg5yO0DTIukcs8XUBgOKeenKEE+VWf/gjTMCiBQ4XRrwl9Iu62cJVW3dkcHmylUUpfK+i1BT",
  "XGyVsp/SZW8qFWJE1+gw0IChnzFY+Sf1nnjI3Ku5doa89pEf9vIPK+h4ZVY1XhZlFAYWtfXv5wuNyjDnF0hMU/jHnL8jPWZ88BluapyfTTzM",
  "4Z/hp3SJocNlebqUuja/+Rv8+W6RxQdQuo55Fr+AZLrecZ9tZAnpyHq0nS8AvBzh7Pzb+W1xk+KIDFZ44awqVH92jhsoHj7cluYxbge7Bq9q",
  "gae8wz8L24aiVQmeBlq9Zv+bArRJQcro+8+/B6fGZywUe7216owRXVrFpWJmomnGefpdCDkUDw4EsuEkcyrg0NNcK75pEd/1bEtKeRvVPDDV",
  "2+cLUk/OS0vw6zJ1cAadj1lZukQuf6XFg/WX6Q5a9OGHZSvcZTOGcXEzXwZg1BNlKN5WEIE+a7fbmgyYp7p9gOOMJ7mKiKUkhg2Y9sN4tYzk",
  "DnHtouOZrg6/aOfhKxJjGQMdCaeadxaWnRCR06fpuwKuAFUPVyTRerQOTM9rrSpyxVvjcAnitErRDpSsRzuZIgMv3OqecXV+RuP9ouqdp9qX",
  "26zYceqW+oGko0IIvwdrFsQH/dYf1Dzhm1fKEOv0NfQ0v3ZIrsurnCr5dApHy6qjm9dcmQny0DfmDhI2BwvGFK84Z7tOqzOJ+eEGyNTLNWUS",
  "/SMuF5bUcdZjbHgSpXZ4h2CmgonDiWu23MsyGkavaLFukthDNDkLVQFz5YiT4v8lOWmQ2JiR33douEXiTI9PsQKnfjq/UhzZLrON+pscpQww",
  "XBHw0klo5b6D4m8VixgLfF3anQu6tjFnvEUFz95wDAw3fvOQAf3tJ+4gC4KtaphGHxdkpuKcpmOGzhAUiYxLvmPw/vFzOr5tEdUOYEOiUc6O",
  "0y44iRkSmTssxT6mxpr0PV5uTwM8X0pP7OhJEJCINByRlyr41kWcliuRq+uPem0+6TkxRQG4OV9HjuYBOkFA/6Jp/qGImfVE2wBMZBbTYnbG",
  "CEicfb+3qjkMuh+ABPW/xPgMih+HbFqhyVGSTmVlbAAWVQ50ggwfSuUAwbiQkayATnglBV6MZK2D2PyL4TCpt0IxppdvD+iD9EuPXsNeNliP",
  "xYRxS2fHRFAxOr+c8GLW+8n4An2cT8jqDFsZVQL37iZKXJtdbWKIynM0buasPSvHc4Vc+abR1iiiLrJY6pgksZtpL2apJuPjvUgs3Q+NJx/7",
  "40lmwPC3TZEMHr4sc1gHGFimjMHOApZ9/Vd1DKPkjP9cm+4lqqXNO3IShRob3hSepd7BqFJMAUtmEON3AWuFNPQ/DqbWwIH2nSukUK/WIhur",
  "c/LysFKPpR/WjArY+RA5acXCUz06D1z96e7xzDIyQ3E3z6L/risaaLg5u0JsrwVjxsC+YI48aQ7Vygqj2Nxqb3y9eQQWQkYvV1+cNK8zfGnV",
  "D75UNqvqQSNW0XKsySR3sQ7Fcc6EtxfyLOP5UFjXIpKR4ef85+wQoxKS4szjBmWZPxigu3aOFcqGbOidawJiPndxJVC1eem+314pjgIwz6hQ",
  "B/362BlndXb4yOggKUNFQHU83lIvuIsa8+rn9lpYiXkaw+VurbguT6P8OIazzzVmEabw2EB5E7aMMFQgjwWZjRA9MWA2gdulQohKisFpSb1l",
  "AJI04xLSBDiXQPHAa5B+ZjDyUxecP2g8qZeGIo/POm9/VUi8VYYst+6ib2U31XIcGc7RzbPbvQtI8PIZgO4s3SvqnFaaeBOCepzc52uzqcmN",
  "w/3Bx8yJYS702ERoCLv0mDCHU6DOWY+/al5iuDK9xOyz9RxrmQKQU9XJRh71MKembVS02FUxEeu9TvHcdTE9xy15sTPstdFtsqkzoPLBeqmw",
  "PK471uJIO+/Hyk1ZaGH1TzFBNaFkeU7XXrDxPsiVgT2ygjZF4eeFyzc7rsJPuFPB81hKfDONXIpdS5fiqxsHmM44VKEOkPbcK5E6LFtNMo3F",
  "gnVWwDhB8LesLy0ujRJjqTuDfcxayP5yPuDNhYMrI8VEKyvxNmE9e3k24aj/ZJ7Bu5Phf+rB/hWVMsUa6T9Qdpy7gjyafzbez0s5pjXxeXjN",
  "eerVJCgZOBeV6rMsSbiRJI+Z0NIvPj/l8k432GA3YxvgK0dpDvMFNY4aiw5y5iMdeL3u5gtMEsFjV166W/7A4beZKrar3gRNxRj/RyI/ZpAd",
  "Abuk0DrHBeZYRDmCZZXtlYXWZlDsiy8HxdhaV2aUyURzpesJVptlA2Zw9Np0+Hgf94xVTG9cc/fWlFuKubbdQwS2eq5gPs0Hp7NKJ9MGgdcV",
  "gC0OE6w5SjrqCnrnuwdouhusMcmZ7DzJZFOmaLj2sWOwQQTK8YI2oDA22527i7lnig5SSYQhyRc1ZX2VhMg6lxmwDAT3eH/9B67wHCyUqwZ/",
  "B+NLzJyio2UXHnBSCSKQlnBSIbZOTw7e/MKlvPWFP8HVp4A/m6QuSxL0iYViYzg6IXbM1RJzAH1qP9Pv52J4nlIcCk3LSCa9rfFnPtY+9RSn",
  "wdEUy52aiCv/KiVJmHaleHYKqaWBRiQEGVPqKhyfH+0U4d7KL8V9fDObLUx5Go9kIDXkVYQNkROYttSIg+cDCn6PKe/8GpN0n6NN9YZofw+Z",
  "6yw3gYOez/RAK3+GvDAGQuvFUnKKlxN9njWZFfpW53e6e1hQjjnls2DNeZCga31fklFNj5R480HFHnm0+f6atSHxOFLw8f5SyBIeuucHt5OR",
  "KEmBDvjIHQELcUGA0FRqouhJkCu8AFLKABZ/ZIOY7bGuyR0TUoLRPLEtyhFYFJUNn3LQeYGudW+xiZnMVBt5bVMayBS1eqIzwHgA6jLNT4hk",
  "yuAiCjGJz1yup5pMGVTXr3DD/RNUSm+hj3jAVjNEeVT9T5DYL0nj9TVkhPYAf4Dom6q7UCPnkYOIhVIdULYQOgqGzQriOU2hkNcRYZVmiMwk",
  "D14oDZ8Aqmo59wX9x14Pwypl9XmPVrANdIZAeXW2pCyPdSmFPXZeCHfMm7hD8UQbqcNwYj0W4DweNK9EIL3X/ca8qxi+6v5X3WR9/t6+mxOE",
  "e5MTt61v6wLvS7DEZCSmf7ugLdQrWBX8kaiEMJOyJK4oUiS28uu9ANOfki7ytzI2sdZ/yLB+qq701prj+Nc47E3UDi++7fVwEUw5bbZ69FOk",
  "uio3LkGWn+v/V6YF6BhdG1kfd74FN8dN0jksvXmgrfJiQRu0f2RR9RMO4v3z3cgbbQewBi22nY9jzygpXqGyOKhj7lh5NvTYLvnPN4Yd040w",
  "bR/KfVRnAes6vu8eusXJO9EJmCTwEW9Kf4k2ZX5Q6NoTEX0w5zp3y1hhcsHv9nFnwz16+DdljjkJlj6EaKNNLHiJdrKNwdwmVeEFwqGODBSB",
  "N/X9lWFp+01sknhqqGmYR1sLj2IYq+TS9nQHnYL5OG6nEJSwrV541vo0ytkdu8s7oGw2opsFmy9kt5eYMiXEBV2dqH5nZwgrAAaoB0tJkiq5",
  "NzHBNYRYO4WPJjuUOAWdSePqki/jBbRff0Z+ZZkPifnngS7KeEZBN5tmNJkBIK1BcJpmG/3E+GqrrIw3RYHFuJwkLVxEcx30wKFL3jZlC2Ew",
  "5AA0epOH17yu0NAnqj+Pkr3ayGoqu6e9MZ813ofTTFilJfxWHTGHjAaW/o6EG1eeukMUNRi8E3HOe3maxl4MzYV7Hl1N0kd49ngS1lFMlN18",
  "pxFwHr8FWZJn9JMOL79p6oUJ5GmVD9YQVsnskJ4BbE+jujqIqwYA5dvK5mQmxRyuPF8kRfVFU0QjtSNTfvQIebGgwpG1czwqfgWJr0pqHVCV",
  "gX0YHhtHtqCGrRcDWWkT0ER21aa916k3cT3J9bB0OH22jND7/B/80xIHIlM8odpukSLp5Id2h1Y21zcc1oONcKkKpEBcwi+WWDd9/eMy4Hmo",
  "yetpbfUwo/3iPCy4PZOw43PUVkuo5QB/sthHPAB4KOJF+M7qHHmfX6/Yc0YBgJEsT3D827XwR09CCZS7emeAqSv124a/vUI4cXR3gbT80nG7",
  "qNzVI2u4LgLA/yTn2kfzspUJ0TW8Gz10Kfe8x4X9/McyjLsmq1zQH7yn8nJvbjnz8A2fA8BrCRAoOzwaRG90Xq5OMjrART9upgG1BLOkq571",
  "QPEdkQqSQ8hiT9Ax43d9enM06cX7bH5bB2kpynddiZ0ePxw22Prx5z7xB6F1BOAJIkYgG0vPMEIsZSRl79ZS29JqGt4ih1lcZ42vS6fO11x8",
  "ScwAR+XbjznKLURDtSl3OjE9ulBoYx6CmgH/x4lyACC2dBy70ooJu0m7IjXUkFZTbLYPUJeouHQm7H64VQBl9slCYD8Odo23rPu9tMlIeuSX",
  "o/AUSimRbsVoy731FEH44/vsfJa5aEjzJOLBlKSeXyNCA7pYi9iuZ63bLii1mHLilrRKu3DX01/qQ8/zIP6mqBvLzfpfLLSYBlxteS3ipYAK",
  "/nWovJqhgPO+6ugg0KCz3C/JbjKrMViWuTjbTc8AVLItBrPNwpDSdyy1kDMKtULvVLukqpYv6rueWI/f1OLJOCT+UcyIx9q2JOe0F/0nqubc",
  "Bvjp7V1qOX2kgvk8jlR6S0qJOsYUEWoRG/9NU+6gJUySTNVjnmBMdUhaUQYZtfdBdcW+sEgKOFMakrkxfb7b+0a2GdqkvV3a4MKvfRRzsZHF",
  "DFwnT+TLmtznhQ2H0Z1e522Y4qjXIq80hWT27+9847oHUmeSGhNbCqgvzDuIy94Kqp4LLfLAt9m958WcDmb+c0RfxgVxXkGAE7YC/gkRHst+",
  "ELdmn8ZAP+8uDUZ+R57YaRwlWh3VuteUQAvwjWoaYVSXtwWzzhRa0R04xTbClBrSpu/y4JlQn20IMWkMOBRXcIreij7/Ubl6ohRg74n6rq7v",
  "8SMgNAiqrVxrfgd/PUV1wO1Cikgs0oIQKpf1durbVGrcqoNpWZaq3z1goYRNXCxffxzVyaocMgHnxpwRBnyQqios/j8tqnEGr25yI995VRHI",
  "njUWBgg8GbDYmZlBuI7se++35fkizxb7BwkHfOshoUC11YHF8qW1SwtN3fMJ0+j3LH5z7ZBehGF76nXZvvy8ZC/2hPy+26yzpstuGh94rJ/R",
  "y+vPpoJQPQPq/Fn3coBlXcL+ws7/a9n4ZWz3L2RbuXAEX3H7uGus++jQdann4cDiqMeQtb2MXOvNVntWkvcLy00pTWZr7MxZQWMQtAccmqB3",
  "pixH0OEzP9Mnnd+v4NfbDaJSMy+8OpYFtPROEWFat4Xp7ZMKdxjbc2yWhrMkm+9sD/Rp8Up6H4GBzuKpYa5fNP2gw4ZFj32hj37VtTUgeeNX",
  "wbnqTlEccu38980ndBjQ8qOAEyI3t2VPMnqaCEP8sKcW+yO5oFqFR3aDwAaueY4ZOI9Lzxcr9mGClQW11l6+JGgHY1BYZI/6D9JOLPczo7e0",
  "wo0437qv+H26eWomaGLUi6/6U4Dlhnp5npVrv2P4DryP2cEf6ygF861qk+f0fBQ3oRGUrr8W09EOHnwfgkKlq+WoIUZcgeORuA8aFZdMzs8F",
  "m6M4GrNi/bQvcaTkA0VPoO8rWvOaCcV7LqGKopW+qg+mif6hwR4j03Nd4A3X1Gr2C7VuSc9XOavXTjIXvtATpehO+LGZHTadhnqIOxdnonLg",
  "IT7HMG6dPT9tr6WB27FUlApq37EDUAgsm2n4ptfdnzoJxnbnrG9buioYrOl5klSYeX5gi4G1Y2XD3DxSf+wo6MzuXpRqs0ol2RkvOdEi5l9t",
  "pl87NF6fcvkGwsl7TIcHTjbceXmvgfQVVeytXArHPJI2WRlriUhkVsWIBmVcXA65wpFD0j7BC9z0fL/WAoHrl3DufzTpN5vLxuN5IXBEt1eR",
  "zzR0DofRKbl6Aj2kR+buv+NtF9qv3/4G5F7MGdE2+rXt7cZEMHbR0r+wbHShDx4Mw1zZqWHZOIR08sITyz5p7RuT0lNPHlstKJ6kUSGEL2Yd",
  "fSrNwwTYK0OMIaUkdC1x3K7Yr4RLOLrcc2SXK4VioaMLmfcn5Va7MCXJDUSmrn0Zr+jXmR5KpnPQ6xRy1qpoPqwiWihu9PA/ymoxVr3EC5yt",
  "Oc2L8sB4PgEMLqy3M7FbL6MKreabrq5zSnIUZB2pWFsC17ThMES9xd85ov5IO2Sy+XmiTNiYHwYyR7DSHXBxvAih5CJcMabpjLvu51h9FDNv",
  "PNlCdjw8KiP56F0i0MWIF0z2xS2m0/Tksvcn/eWqWlDGfFBtnLWyxVDUyJGIZwmG+uwbyr4Xx1CRBriEdfS9BpT/4UTYuzNPUK0ffcOgNJcG",
  "QXZOxTeE+OvQypweV/NNeQnXPkZ3G+53B77y4SJ48z8TRJTktXn64R5Lwe9deAFXGGftYUiJNsyc6Pv4DMrByt9PZ1KRqJPF4wxMjiRf9136",
  "1hWXsO9AJk8SM0XI9oOYJbiBfOhqQJwJLjAJPeGrEO3cRLZzkJURaj4seBrR6mgJM7RCXHKDCMPEolkuFGrU7tEmfOTpy6PgX8GohHFcDC14",
  "35p+cdOw2d0G39EW+JbXFsRKhaRlZx2EHfy/y/O34HGr4cWuxfBkAVYwSFC+PvfejAWIfa9vpdMPIK2eMFSLnBFVnCaowoZfoJM7pl5LtTR5",
  "gqoBrqWhmm8F9N8XhZHSRgMfANEO9AzRN2hkvedMuljbpGXniOQKOim7Wp50AoXQVTApqNOtWTC7zCdjgEeFS+oFxuntf3FwYkPMWXT4vqG3",
  "/eLIYrs6sbvQ2IA2ZF3Z+jyoRX0KtRXnlwoUoOFsA3BK0Yn0rDIftcJfC2I+DAGCiIRnD/sGpOtL5FBH5pY2PFaa3a3z46QYSR5pya1rkuqI",
  "BNLbaQCzoDM6IEeXacNZsm6pSChTlQ490Q0S6I52UR910e5h0a/ulRMQFZlg4xjvDt5wqhHAjuSW1ACboLcHNhMCEYMtgt8jolIGwkTyufOQ",
  "vET4EbfZuAfgWeOBq/8R2p1NmhRvpDG/0rf5SWs+QEYRAAToOw1A50AwCsnneDtWZd4tsFUHhXEHy7Air99ahIGNR4uNBHKx515EYrc3LK6J",
  "leWobw6e12udKihiK8cN+6z9iip83DwxqwFRvGh0nh7R5ySAdvV+W3kAY+4X5PtuIcYRAkbO3Z+pGPs7CFpetBR0LDENZuDs5dcSFtj6DsYs",
  "nf/f04DSl4D3VBJxvuQF/y/mvvzO94KlI3RXZ6TkfdSGbQQOgqSOmliMPTn/OIK37/dq7JnhL6ZpchXLFEwJHtkNe6A+7BE/knMnnWbGTW3N",
  "sIx7DC2PiksleumFZoCZtZEusTeAi00UsIgFuGUDmn13ST/odZPsP4WrHuwJby1TFgaJD3RnFIP2Sbllsrlt0OxvfcmfXguC0UTGe4CJ9iU6",
  "SJaQ0dfA+6H/IyDVt5dHRshCbHY1Xa4u61x4NsdxhgUC8WLVgJD2Z1AJ+5mlexod0DmOJIptqL0SdIEJUJ1o6PCYRxgQSVv2plm8lIoO58Go",
  "LYslK4KCcn3QQ4RF5Z8bwRfVq+kJDf5Xf+RXQxJTI2KndrU+c7jxynRC8bohx8jHeo3mzCj0TN4Q47Lz1nIHX9kzkrl4XWb556g52m9hoUtT",
  "R0hkMc7/y8uNkNQI506cHt6dAlyetW++d1ASpj5SuN65vUgGEuLfjrIbVTyPbF/rGpa4DvVqC85EMks4+srwP4lvxHSpU/xnuxvkpwwRaEdn",
  "dzIkC7yPxBplsGnUAg+hMrQfdghpwT+wNquT/DDtxZ7qhjGCuktVNum48Dn+E49aE8EmMN+DT7P6SLr7VtzMbjXtvDYomjlbWte7RvGrFnsz",
  "GOZHSV5LqcXzAnTcnj6zTBBqGIIA4Evkc4cJ"]

private def entryBase64 : String := String.join [
  "hm5jZXJlbW9ueS1maW5hbAEBWCCY4ZV5pWohrlNx+oMhjhEv6FMHVJt/47PXV4K6ADKaSFggRtTx0iyxx/sQprUCiTMaLoVQtAFyK3LJkd9R",
  "alehwh2BAg=="]

private def decode64 (s : String) : IO Bytes := do
  let some raw := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture")
  return raw

-- Other roles have distinct synthetic public keys for authority validation.
private def points := Sig.Ecdsa.P384.multiplesAffine 16
private def key (index : Nat) (record := false) : Authorities.SigKey :=
  let ec := match points[index]? with
    | some (.affine x y) => (⟨#[4]⟩ : Bytes) ++ fixed 48 x ++ fixed 48 y
    | _ => ByteArray.empty
  let pub := fixed 1952 index ++ ec ++ if record then fixed 48 index else .empty
  ⟨if record then .of "mldsa65-p384-slh192s" else .of "mldsa65-p384", pub⟩

private def block (pub : Bytes) : Authorities.Block :=
  ⟨⟨key 1, key 2 true⟩, ⟨key 3, key 4 true⟩, ⟨"log.example/election", key 5⟩,
   [⟨"east.example", key 6, key 7 true⟩], 1, [⟨key 8, key 9 true⟩], 1, 2,
   [⟨1, key 10, key 11 true, .of "one"⟩,
    ⟨2, key 12, ⟨.of "mldsa65-p384-slh192s", pub⟩, .of "two"⟩,
    ⟨3, key 14, key 15 true, .of "three"⟩]⟩

private def field (b : Bytes) : IO CeremonyFinal.Field := do
  if h : b.size ≤ headerLimit then return ⟨b, h⟩ else throw (IO.userError "bad field")

private def hashBytes (b : Bytes) : Digest := ⟨sha b, Log.sha_size _⟩
private def repeated (n : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 n⟩, by change (Array.replicate 32 n).size = 32; simp⟩

private def unwrap {α} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

private def refused {α} (result : Check α) (reason : String) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError ("accepted instead of " ++ reason))
  | .error e => unless e == reason do throw (IO.userError ("expected " ++ reason ++ ", got " ++ e))

def main : IO Unit := do
  let definition := repeated 0x11
  let record := repeated 0x22
  let hd := ElectionContext.definition definition
  let pub ← decode64 keyBase64
  let a := block pub
  let sig ← decode64 signatureBase64
  let element := fun n => point (power g n)
  let keys ← unwrap (ElectionContext.Keys.read 3 (element 7) ([10, 13, 16].map element))
  let b : Body := ⟨2, record, ← field (element 13), ← field keys.jointBytes, ← field sig⟩
  let entry ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (← decode64 entryBase64))
  let raw := codec.encode b
  let e : Evidence := ⟨entry, raw⟩
  let checked ← unwrap (verify 1 definition a 2 record keys e)
  let run := verifyWith 1 definition a checked.validated 2 record keys
  let _ ← unwrap (run e)
  if ElectionLock.signatureOK pub (signingInput 1 hd b) sig then
    throw (IO.userError "cross-row signature domain")

  -- Change one entry coordinate or rehash malformed bytes to reach the decoder.
  let rehash := fun bytes => Evidence.mk {entry with bodyDigest := hashBytes bytes} bytes
  refused (run ⟨{entry with critical := false}, raw⟩) "encoding.shape"
  refused (run ⟨{entry with rowType := .of "ceremony-commit"}, raw⟩) "row.unknown-critical"
  refused (run ⟨{entry with version := 2}, raw⟩) "row.unknown-critical"
  refused (run ⟨entry, raw.push 0⟩) "row.body-digest"
  refused (run ⟨entry, ⟨Array.replicate (headerLimit + 1) 0⟩⟩) "row.oversize"
  refused (run (rehash (Cbor.encode (.array [])))) "encoding.shape"
  refused (run (rehash (Cbor.encode (.array (List.replicate 6 (.uint 0)))))) "encoding.shape"
  refused (run (rehash (raw.push 0))) "encoding.trailing"
  refused (run (rehash (⟨#[0x98, 5]⟩ ++ raw.extract 1 raw.size))) "encoding.not-shortest"
  refused (verifyWith 1 record a checked.validated 2 record keys e) "row.id"
  for wrong in [[], [.uint 1], [.uint 2, .uint 2]] do
    refused (run ⟨{entry with publicFields := wrong}, raw⟩) "row.public"

  -- Rebind both hashes so changes reach the ceremony and signature checks.
  let rebound := fun body =>
    let bytes := codec.encode body
    Evidence.mk {entry with
      id := hashBytes (signingInput 1 hd body),
      bodyDigest := hashBytes bytes, publicFields := publicFields body} bytes
  for i in [0, 1, 3, 4, 0xffffffffffffffff] do
    refused (verifyWith 1 definition a checked.validated i record keys e) "ceremony.incomplete"
    refused (verifyWith 1 definition a checked.validated i record keys
      (rebound {b with index := i})) "ceremony.incomplete"
  let fewer ← unwrap (ElectionContext.Keys.read 2 (element 7) ([10, 13].map element))
  refused (verifyWith 1 definition a checked.validated 2 record fewer e) "ceremony.incomplete"
  refused (run (rebound {b with guardianRecord := definition})) "ceremony.incomplete"
  refused (run (rebound {b with shareKey := ← field (element 10)})) "ceremony.incomplete"
  refused (run (rebound {b with jointKey := ← field (element 8)})) "ceremony.incomplete"
  refused (run (rebound {b with jointKey := ← field (point 1)})) "ceremony.incomplete"
  refused (run (rebound {b with shareKey := ← field (point 0)})) "suite.element"
  refused (run (rebound {b with jointKey := ← field .empty})) "suite.element"

  let [one, two, three] := a.guardians | throw (IO.userError "guardians")
  let swapped := {a with guardians := [{one with recordKey := two.recordKey},
    {two with recordKey := one.recordKey}, three]}
  refused (verify 1 definition swapped 2 record keys e) "ceremony.signature"
  let wrongClass := {a with guardians := [one, {two with recordKey := two.key}, three]}
  refused (verify 1 definition wrongClass 2 record keys e) "definition.registry"
  for offset in [0, 3309, 3405, 19628] do
    let bad := sig.set! offset (sig[offset]! ^^^ 1)
    refused (run (rebound {b with signature := ← field bad})) "ceremony.signature"
  refused (run (rebound {b with signature := ← field (sig.extract 0 3405)})) "ceremony.signature"
  IO.println "ceremony-final record signatures, projection, authority and key checks passed"
