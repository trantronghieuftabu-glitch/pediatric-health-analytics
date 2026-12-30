from train_experiment import run
if __name__ == '__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--smoke',action='store_true');run('v3',p.parse_args().smoke)
